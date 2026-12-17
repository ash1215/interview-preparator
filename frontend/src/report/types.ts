import type { Evidence } from '@ip/shared'

/** What the replay is pointing at: a moment in the conversation, or the code at the end. */
export type ReplayTarget =
  { kind: 'turn'; turnIndex: number } | { kind: 'final'; filePath?: string; line?: number }

/** Where a piece of evidence leads. `null` for a quote that could not be placed. */
export function evidenceTarget(evidence: Evidence): ReplayTarget | null {
  if (evidence.turnIndex !== undefined) return { kind: 'turn', turnIndex: evidence.turnIndex }
  if (evidence.filePath) {
    return { kind: 'final', filePath: evidence.filePath, line: evidence.line }
  }
  return null
}

export function evidencePlace(evidence: Evidence): string | null {
  if (evidence.turnIndex !== undefined) return `Turn ${evidence.turnIndex}`
  if (evidence.filePath) {
    return evidence.line ? `${evidence.filePath}:${evidence.line}` : evidence.filePath
  }
  return null
}
