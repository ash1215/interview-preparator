// Deterministic runner for tests (PLAN ground rule 8). It never starts a process: the test says
// what each call returns, and can read what was sent.
import type { SupportedLanguage } from '@ip/shared'
import type { CodeRunner, ExecutionRequest, RawExecutionOutput } from './types'

export type FakeResponder = (
  request: ExecutionRequest,
  callIndex: number,
) => RawExecutionOutput | Promise<RawExecutionOutput>

export class FakeCodeRunner implements CodeRunner {
  readonly calls: ExecutionRequest[] = []

  constructor(
    private readonly responder: FakeResponder,
    readonly id = 'fake',
    private readonly languages: readonly SupportedLanguage[] | 'all' = 'all',
  ) {}

  supportsLanguage(language: SupportedLanguage): boolean {
    return this.languages === 'all' || this.languages.includes(language)
  }

  async run(request: ExecutionRequest): Promise<RawExecutionOutput> {
    this.calls.push(request)
    return this.responder(request, this.calls.length - 1)
  }
}

/** A successful run that printed `stdout`. */
export function okOutput(
  stdout: string,
  extra: Partial<RawExecutionOutput> = {},
): RawExecutionOutput {
  return {
    run: {
      exitCode: 0,
      signal: null,
      stdout,
      stderr: '',
      timedOut: false,
      oomKilled: false,
      outputLimitExceeded: false,
    },
    durationMs: 5,
    ...extra,
  }
}
