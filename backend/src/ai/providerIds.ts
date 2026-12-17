// Provider ids the backend knows about. Phase 3 attaches an implementation to each id.
export const PROVIDER_IDS = ['claude-cli', 'cursor-cli'] as const
export type KnownProviderId = (typeof PROVIDER_IDS)[number]

export function isKnownProviderId(id: string): id is KnownProviderId {
  return (PROVIDER_IDS as readonly string[]).includes(id)
}
