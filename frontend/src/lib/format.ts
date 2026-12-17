/** 754_000 -> "12:34"; an hour or more -> "1:02:03". Negative values count as zero. */
export function formatClock(ms: number): string {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000))
  const hours = Math.floor(totalSeconds / 3600)
  const minutes = Math.floor((totalSeconds % 3600) / 60)
  const seconds = totalSeconds % 60
  const mm = String(minutes).padStart(2, '0')
  const ss = String(seconds).padStart(2, '0')
  return hours > 0 ? `${hours}:${mm}:${ss}` : `${mm}:${ss}`
}

export function formatDateTime(epochMs: number): string {
  return new Date(epochMs).toLocaleString(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short',
  })
}

export const ROUND_LABELS: Readonly<Record<string, string>> = {
  dsa: 'DSA / coding',
  lld: 'Low-level design',
  hld: 'High-level design',
}

export function roundLabel(roundType: string): string {
  return ROUND_LABELS[roundType] ?? roundType.toUpperCase()
}
