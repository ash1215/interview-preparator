import type { SupportedLanguage } from '@ip/shared'
import type { CodeRunner } from './types'

/** Runners by id, with one marked as the default for interviews. */
export class CodeRunnerRegistry {
  private readonly runners = new Map<string, CodeRunner>()

  constructor(
    runners: readonly CodeRunner[],
    private readonly defaultId: string,
  ) {
    for (const runner of runners) this.runners.set(runner.id, runner)
    if (!this.runners.has(defaultId)) {
      throw new Error(`default code runner "${defaultId}" is not registered`)
    }
  }

  get default(): CodeRunner {
    const runner = this.runners.get(this.defaultId)
    if (!runner) throw new Error(`default code runner "${this.defaultId}" is not registered`)
    return runner
  }

  get(id: string): CodeRunner | undefined {
    return this.runners.get(id)
  }

  ids(): string[] {
    return [...this.runners.keys()]
  }

  /** Whether the default runner can run `language`. */
  supports(language: SupportedLanguage): boolean {
    return this.default.supportsLanguage(language)
  }
}
