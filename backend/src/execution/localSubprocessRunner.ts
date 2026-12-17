// Runs code as a child process of the backend, in a temporary directory. This is the weaker option
// (PLAN P6.3, DESIGN §8.1): there is no isolation from the file system, the network or memory
// limits, so it is used only when the user sets `IP_CODE_RUNNER=local`. The Piston sandbox is the
// default.
//
// What it does guard against: runaway time (the whole process group is killed), runaway output
// (capped), leftover files (the directory is removed), and leaking the backend's environment into
// the candidate's program (a minimal environment is passed).
import { spawn as nodeSpawn } from 'node:child_process'
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import type { SupportedLanguage } from '@ip/shared'
import { terminateProcessGroup } from '../ai/processGroup'
import type { KillGroupFn, SpawnFn } from '../ai/types'
import {
  MAX_OUTPUT_CHARS,
  SandboxError,
  type CodeRunner,
  type CompileOutcome,
  type ExecutionRequest,
  type RawExecutionOutput,
  type RunOutcome,
} from './types'

interface Step {
  command: string
  args: string[]
}

interface Plan {
  compile?: Step
  run: Step
}

/** Executable names per language. Overridable so tests need no real compiler. */
export interface LocalCommands {
  python: string
  node: string
  javac: string
  java: string
  gpp: string
  go: string
  rustc: string
}

export const DEFAULT_LOCAL_COMMANDS: LocalCommands = {
  python: 'python3',
  node: 'node',
  javac: 'javac',
  java: 'java',
  gpp: 'g++',
  go: 'go',
  rustc: 'rustc',
}

const PROGRAM = 'ip_program'

function sources(request: ExecutionRequest, extensions: string[]): string[] {
  return request.files
    .map((f) => f.name)
    .filter((name) => extensions.some((ext) => name.endsWith(ext)))
}

function planFor(request: ExecutionRequest, commands: LocalCommands): Plan | null {
  const entry = request.files[0]?.name ?? ''
  switch (request.language) {
    case 'python':
      return { run: { command: commands.python, args: [entry] } }
    case 'javascript':
      return { run: { command: commands.node, args: [entry] } }
    case 'java':
      return {
        compile: { command: commands.javac, args: ['-d', '.', ...sources(request, ['.java'])] },
        run: { command: commands.java, args: ['-cp', '.', entry.replace(/\.java$/, '')] },
      }
    case 'cpp':
      return {
        compile: {
          command: commands.gpp,
          args: ['-std=c++17', '-O2', '-o', PROGRAM, ...sources(request, ['.cpp', '.cc', '.cxx'])],
        },
        run: { command: `./${PROGRAM}`, args: [] },
      }
    case 'go':
      return {
        compile: {
          command: commands.go,
          args: ['build', '-o', PROGRAM, ...sources(request, ['.go'])],
        },
        run: { command: `./${PROGRAM}`, args: [] },
      }
    case 'rust':
      return {
        compile: { command: commands.rustc, args: ['-o', PROGRAM, entry] },
        run: { command: `./${PROGRAM}`, args: [] },
      }
    case 'typescript':
      return null
  }
}

interface StepResult {
  exitCode: number | null
  signal: string | null
  stdout: string
  stderr: string
  combined: string
  timedOut: boolean
  outputLimitExceeded: boolean
}

export interface LocalRunnerOptions {
  spawn?: SpawnFn
  killGroup?: KillGroupFn
  commands?: Partial<LocalCommands>
  /** Where run directories are created. Defaults to the OS temp directory. */
  tempRoot?: string
}

export class LocalSubprocessRunner implements CodeRunner {
  readonly id = 'local'
  private readonly spawn: SpawnFn
  private readonly killGroup: KillGroupFn | undefined
  private readonly commands: LocalCommands
  private readonly tempRoot: string

  constructor(options: LocalRunnerOptions = {}) {
    this.spawn = options.spawn ?? (nodeSpawn as unknown as SpawnFn)
    this.killGroup = options.killGroup
    this.commands = { ...DEFAULT_LOCAL_COMMANDS, ...options.commands }
    this.tempRoot = options.tempRoot ?? tmpdir()
  }

  supportsLanguage(language: SupportedLanguage): boolean {
    return language !== 'typescript'
  }

  async run(request: ExecutionRequest, signal?: AbortSignal): Promise<RawExecutionOutput> {
    const plan = planFor(request, this.commands)
    if (!plan) {
      throw new SandboxError(
        'SANDBOX_UNAVAILABLE',
        `The local runner cannot run ${request.language}`,
      )
    }
    const started = Date.now()
    const dir = await mkdtemp(path.join(this.tempRoot, 'ip-run-'))
    try {
      await this.writeFiles(dir, request)
      let compile: CompileOutcome | undefined
      if (plan.compile) {
        const result = await this.runStep(
          plan.compile,
          dir,
          request.compileTimeoutMs,
          undefined,
          signal,
        )
        compile = {
          exitCode: result.exitCode ?? -1,
          output: result.combined,
          timedOut: result.timedOut,
        }
        if (compile.exitCode !== 0 || compile.timedOut) {
          return { compile, durationMs: Date.now() - started }
        }
      }
      const result = await this.runStep(plan.run, dir, request.runTimeoutMs, request.stdin, signal)
      const run: RunOutcome = {
        exitCode: result.exitCode,
        signal: result.signal,
        stdout: result.stdout,
        stderr: result.stderr,
        timedOut: result.timedOut,
        oomKilled: false,
        outputLimitExceeded: result.outputLimitExceeded,
      }
      return { ...(compile ? { compile } : {}), run, durationMs: Date.now() - started }
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  }

  private async writeFiles(dir: string, request: ExecutionRequest): Promise<void> {
    const root = path.resolve(dir)
    for (const file of request.files) {
      const target = path.resolve(root, file.name)
      // Workspace paths are validated upstream; this keeps a bad name from escaping the directory.
      if (!target.startsWith(root + path.sep)) {
        throw new SandboxError('SANDBOX_UNAVAILABLE', `unsafe file name "${file.name}"`)
      }
      await mkdir(path.dirname(target), { recursive: true })
      await writeFile(target, file.content)
    }
  }

  private runStep(
    step: Step,
    cwd: string,
    timeoutMs: number,
    stdin: string | undefined,
    signal: AbortSignal | undefined,
  ): Promise<StepResult> {
    return new Promise<StepResult>((resolve, reject) => {
      const child = this.spawn(step.command, step.args, {
        cwd,
        detached: true,
        stdio: ['pipe', 'pipe', 'pipe'],
        env: { PATH: process.env.PATH ?? '', HOME: cwd, TMPDIR: cwd, LANG: 'C.UTF-8' },
      })
      let stdout = ''
      let stderr = ''
      let combined = ''
      let timedOut = false
      let outputLimitExceeded = false
      let settled = false

      const add = (chunk: Buffer, target: 'out' | 'err'): void => {
        const text = chunk.toString('utf8')
        if (combined.length >= MAX_OUTPUT_CHARS) {
          if (!outputLimitExceeded) {
            outputLimitExceeded = true
            void terminateProcessGroup(child, { killGroup: this.killGroup })
          }
          return
        }
        combined += text
        if (target === 'out') stdout += text
        else stderr += text
      }
      child.stdout?.on('data', (c: Buffer) => add(c, 'out'))
      child.stderr?.on('data', (c: Buffer) => add(c, 'err'))

      const timer = setTimeout(() => {
        timedOut = true
        void terminateProcessGroup(child, { killGroup: this.killGroup })
      }, timeoutMs)
      const onAbort = (): void => {
        void terminateProcessGroup(child, { killGroup: this.killGroup })
      }
      signal?.addEventListener('abort', onAbort, { once: true })

      const finish = (fn: () => void): void => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        signal?.removeEventListener('abort', onAbort)
        fn()
      }
      child.once('error', (err) => {
        finish(() =>
          reject(
            new SandboxError(
              'SANDBOX_UNAVAILABLE',
              `Could not start "${step.command}": ${err.message}. Is it installed?`,
            ),
          ),
        )
      })
      child.once('close', (code, sig) => {
        finish(() => {
          if (signal?.aborted) {
            reject(new SandboxError('SANDBOX_TIMEOUT', 'The run was cancelled'))
            return
          }
          resolve({
            exitCode: code,
            signal: sig,
            stdout,
            stderr,
            combined,
            timedOut,
            outputLimitExceeded,
          })
        })
      })

      child.stdin?.on('error', () => {
        // The program ended before reading its input.
      })
      child.stdin?.end(stdin ?? '')
    })
  }
}
