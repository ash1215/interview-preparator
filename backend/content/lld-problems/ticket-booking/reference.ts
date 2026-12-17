export class TicketBooking {
  private readonly owners = new Map<number, string>()

  constructor(private readonly seats: number) {}

  book(user: string, seat: number): boolean {
    if (!user || user.trim() === '' || seat < 1 || seat > this.seats || this.owners.has(seat)) {
      return false
    }
    this.owners.set(seat, user)
    return true
  }

  cancel(user: string, seat: number): boolean {
    if (this.owners.get(seat) !== user) return false
    this.owners.delete(seat)
    return true
  }

  owner(seat: number): string {
    return this.owners.get(seat) ?? ''
  }

  available(): number {
    return this.seats - this.owners.size
  }

  seatsOf(user: string): number[] {
    return [...this.owners.entries()]
      .filter(([, u]) => u === user)
      .map(([seat]) => seat)
      .sort((a, b) => a - b)
  }
}
