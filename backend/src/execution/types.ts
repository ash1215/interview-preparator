// Code execution contracts (DESIGN §8.1). A `CodeRunner` runs one request in some sandbox and
// reports what happened; it knows nothing about problems, test cases or verdicts.
import type { SupportedLanguage } from '@ip/shared'

export interface ExecutionFile {
  /** Relative POSIX name inside the sandbox directory. */
  name: string
  content: string
}

export interface ExecutionRequest {
  language: SupportedLanguage
  /** The first file is the entry point. */
  files: ExecutionFile[]
  stdin?: string
  compileTimeoutMs: number
  runTimeoutMs: number
  memoryLimitBytes: number
}

export interface CompileOutcome {
  exitCode: number
  /** Compiler stdout and stderr, in the order the compiler wrote them. */
  output: string
  timedOut: boolean
}

export interface RunOutcome {
  /** `null` when the process was ended by a signal. */
  exitCode: number | null
  signal: string | null
  stdout: string
  stderr: string
  timedOut: boolean
  oomKilled: boolean
  /** The sandbox stopped the program because it wrote too much. */
  outputLimitExceeded: boolean
}

export interface RawExecutionOutput {
  /** Present for languages with a compile step. */
  compile?: CompileOutcome
  /** Absent when compilation failed, so nothing ran. */
  run?: RunOutcome
  durationMs: number
}

export interface CodeRunner {
  readonly id: string
  supportsLanguage(language: SupportedLanguage): boolean
  run(request: ExecutionRequest, signal?: AbortSignal): Promise<RawExecutionOutput>
}

export type SandboxErrorCode = 'SANDBOX_UNAVAILABLE' | 'SANDBOX_TIMEOUT'

/** The sandbox itself failed (not the candidate's code). Maps to a 5xx response. */
export class SandboxError extends Error {
  constructor(
    readonly code: SandboxErrorCode,
    message: string,
  ) {
    super(message)
    this.name = 'SandboxError'
  }
}

/** Limits the DSA round uses unless a caller asks for something else (DESIGN §8.1). */
export const DEFAULT_LIMITS = {
  compileTimeoutMs: 10_000,
  runTimeoutMs: 5_000,
  memoryLimitBytes: 256 * 1024 * 1024,
  /** The JVM reserves more address space than the other runtimes. */
  javaMemoryLimitBytes: 512 * 1024 * 1024,
} as const

/** Stored and shown output is cut at this many characters (PLAN P6.3). */
export const MAX_OUTPUT_CHARS = 64 * 1024
