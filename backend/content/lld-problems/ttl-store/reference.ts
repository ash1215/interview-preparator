export class TtlStore {
  private readonly entries = new Map<string, { value: string; deadline: number }>()

  put(key: string, value: string, ttlMs: number, nowMs: number): void {
    this.entries.set(key, { value, deadline: ttlMs <= 0 ? Infinity : nowMs + ttlMs })
  }

  get(key: string, nowMs: number): string {
    const entry = this.entries.get(key)
    if (!entry) return ''
    if (nowMs >= entry.deadline) {
      this.entries.delete(key)
      return ''
    }
    return entry.value
  }

  remove(key: string, nowMs: number): boolean {
    const entry = this.entries.get(key)
    this.entries.delete(key)
    return entry !== undefined && nowMs < entry.deadline
  }

  private sweep(nowMs: number): void {
    for (const [key, entry] of this.entries) {
      if (nowMs >= entry.deadline) this.entries.delete(key)
    }
  }

  count(nowMs: number): number {
    this.sweep(nowMs)
    return this.entries.size
  }

  keys(nowMs: number): string[] {
    this.sweep(nowMs)
    return [...this.entries.keys()].sort()
  }
}
