export class RateLimiter {
  private readonly log = new Map<string, number[]>()

  constructor(
    private readonly limit: number,
    private readonly windowMs: number,
  ) {}

  private live(client: string, nowMs: number): number[] {
    const times = (this.log.get(client) ?? []).filter((t) => nowMs - t < this.windowMs)
    this.log.set(client, times)
    return times
  }

  allow(client: string, nowMs: number): boolean {
    const times = this.live(client, nowMs)
    if (times.length >= this.limit) return false
    times.push(nowMs)
    return true
  }

  remaining(client: string, nowMs: number): number {
    if (!this.log.has(client)) return this.limit
    return Math.max(0, this.limit - this.live(client, nowMs).length)
  }

  reset(client: string): void {
    this.log.delete(client)
  }
}
