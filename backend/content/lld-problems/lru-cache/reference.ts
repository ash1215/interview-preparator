export class LruCache {
  private readonly items = new Map<number, number>()

  constructor(private readonly capacity: number) {}

  get(key: number): number {
    const value = this.items.get(key)
    if (value === undefined) return -1
    this.items.delete(key)
    this.items.set(key, value)
    return value
  }

  put(key: number, value: number): void {
    this.items.delete(key)
    this.items.set(key, value)
    while (this.items.size > this.capacity) {
      const oldest = this.items.keys().next().value as number
      this.items.delete(oldest)
    }
  }

  size(): number {
    return this.items.size
  }

  keys(): number[] {
    return [...this.items.keys()].reverse()
  }
}
