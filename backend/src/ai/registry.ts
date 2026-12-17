// Maps provider ids to implementations (PLAN P3.4). Adding a provider means registering it here.
import type { AiProviderId, InterviewerAiProvider } from './types'

export class UnknownAiProviderError extends Error {
  constructor(readonly providerId: string) {
    super(`No AI provider is registered as "${providerId}"`)
    this.name = 'UnknownAiProviderError'
  }
}

export class AiProviderRegistry {
  private readonly providers = new Map<AiProviderId, InterviewerAiProvider>()

  register(provider: InterviewerAiProvider): this {
    if (this.providers.has(provider.id)) {
      throw new Error(`AI provider "${provider.id}" is already registered`)
    }
    this.providers.set(provider.id, provider)
    return this
  }

  get(id: AiProviderId): InterviewerAiProvider {
    const provider = this.providers.get(id)
    if (!provider) throw new UnknownAiProviderError(id)
    return provider
  }

  has(id: AiProviderId): boolean {
    return this.providers.has(id)
  }

  ids(): AiProviderId[] {
    return [...this.providers.keys()]
  }

  /** Closes every provider. One failure does not stop the others. */
  async closeAll(): Promise<void> {
    await Promise.allSettled([...this.providers.values()].map((p) => p.closeAll()))
  }
}
