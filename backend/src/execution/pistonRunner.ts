// Runs code in Piston (https://github.com/engineer-man/piston) behind `IP_PISTON_PORT`. Piston
// isolates each run with `isolate` (no network, process and file limits), inside a container.
import type { SupportedLanguage } from '@ip/shared'
import {
  SandboxError,
  type CodeRunner,
  type CompileOutcome,
  type ExecutionRequest,
  type RawExecutionOutput,
  type RunOutcome,
} from './types'

/** Piston's id for each supported language. */
const PISTON_LANGUAGE: Readonly<Partial<Record<SupportedLanguage, string>>> = {
  python: 'python',
  typescript: 'typescript',
  javascript: 'javascript',
  java: 'java',
  cpp: 'c++',
  go: 'go',
  rust: 'rust',
}

/** Extra wall-clock time for Piston to start, stage files and answer, on top of the run limits. */
const HTTP_SLACK_MS = 15_000

interface PistonStage {
  stdout?: string
  stderr?: string
  output?: string
  code?: number | null
  signal?: string | null
  message?: string | null
  /** isolate's status: TO timed out, SG signal, RE non-zero exit, OL/EL output too long, XX internal. */
  status?: string | null
  memory?: number | null
}

interface PistonResponse {
  compile?: PistonStage
  run?: PistonStage
  message?: string
}

export interface PistonRunnerOptions {
  baseUrl: string
  fetch?: typeof fetch
  /** Languages the installed runtimes cover. Defaults to every language Piston knows. */
  languages?: readonly SupportedLanguage[]
}

export class PistonRunner implements CodeRunner {
  readonly id = 'piston'
  private readonly fetchImpl: typeof fetch
  private readonly languages: ReadonlySet<SupportedLanguage>

  constructor(private readonly options: PistonRunnerOptions) {
    this.fetchImpl = options.fetch ?? fetch
    this.languages = new Set(
      options.languages ?? (Object.keys(PISTON_LANGUAGE) as SupportedLanguage[]),
    )
  }

  supportsLanguage(language: SupportedLanguage): boolean {
    return this.languages.has(language) && PISTON_LANGUAGE[language] !== undefined
  }

  async run(request: ExecutionRequest, signal?: AbortSignal): Promise<RawExecutionOutput> {
    const language = PISTON_LANGUAGE[request.language]
    if (!language) {
      throw new SandboxError('SANDBOX_UNAVAILABLE', `Piston has no runtime for ${request.language}`)
    }
    const body = {
      language,
      version: '*',
      files: request.files.map((f) => ({ name: f.name, content: f.content })),
      stdin: request.stdin ?? '',
      args: [],
      compile_timeout: request.compileTimeoutMs,
      run_timeout: request.runTimeoutMs,
      compile_cpu_time: request.compileTimeoutMs,
      run_cpu_time: request.runTimeoutMs,
      compile_memory_limit: request.memoryLimitBytes,
      run_memory_limit: request.memoryLimitBytes,
    }
    const started = Date.now()
    const timeout = AbortSignal.timeout(
      request.compileTimeoutMs + request.runTimeoutMs + HTTP_SLACK_MS,
    )
    let response: Response
    try {
      response = await this.fetchImpl(new URL('/api/v2/execute', this.options.baseUrl), {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      })
    } catch (err) {
      if (signal?.aborted) throw err
      if (timeout.aborted) {
        throw new SandboxError('SANDBOX_TIMEOUT', 'The code runner did not answer in time')
      }
      throw new SandboxError(
        'SANDBOX_UNAVAILABLE',
        `The code runner is not reachable at ${this.options.baseUrl}. Start it with "docker compose -f docker/piston/docker-compose.yml up -d".`,
      )
    }

    const payload = await readJson(response)
    if (!response.ok) {
      const detail = payload?.message ?? `HTTP ${response.status}`
      throw new SandboxError(
        'SANDBOX_UNAVAILABLE',
        `The code runner refused the request: ${detail}`,
      )
    }
    if (!payload?.run && !payload?.compile) {
      throw new SandboxError('SANDBOX_UNAVAILABLE', 'The code runner returned an unexpected answer')
    }
    return {
      compile: payload.compile ? toCompile(payload.compile) : undefined,
      run: payload.run ? toRun(payload.run, request.memoryLimitBytes) : undefined,
      durationMs: Date.now() - started,
    }
  }
}

async function readJson(response: Response): Promise<PistonResponse | undefined> {
  try {
    const value: unknown = await response.json()
    return typeof value === 'object' && value !== null ? (value as PistonResponse) : undefined
  } catch {
    return undefined
  }
}

function toCompile(stage: PistonStage): CompileOutcome {
  return {
    exitCode: stage.code ?? (stage.signal ? 1 : 0),
    output: stage.output ?? `${stage.stdout ?? ''}${stage.stderr ?? ''}`,
    timedOut: stage.status === 'TO',
  }
}

function toRun(stage: PistonStage, memoryLimitBytes: number): RunOutcome {
  const timedOut = stage.status === 'TO'
  return {
    exitCode: stage.code ?? null,
    signal: stage.signal ?? null,
    stdout: stage.stdout ?? '',
    stderr: stage.stderr ?? '',
    timedOut,
    // isolate kills a program that passes its memory limit with SIGKILL, and so does a timeout.
    oomKilled:
      !timedOut &&
      stage.signal === 'SIGKILL' &&
      typeof stage.memory === 'number' &&
      stage.memory >= memoryLimitBytes * 0.9,
    outputLimitExceeded: stage.status === 'OL' || stage.status === 'EL',
  }
}
