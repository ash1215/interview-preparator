interface Booking {
  id: number
  start: number
  end: number
  room: number
}

export class RoomScheduler {
  private readonly rooms: Booking[][]
  private readonly live = new Map<number, Booking>()
  private nextId = 1

  constructor(rooms: number) {
    this.rooms = Array.from({ length: rooms }, () => [])
  }

  private free(room: Booking[], start: number, end: number): boolean {
    return room.every((b) => !(start < b.end && b.start < end))
  }

  book(start: number, end: number): number {
    if (start >= end) return -1
    for (let r = 0; r < this.rooms.length; r++) {
      if (!this.free(this.rooms[r], start, end)) continue
      const booking = { id: this.nextId++, start, end, room: r + 1 }
      this.rooms[r].push(booking)
      this.live.set(booking.id, booking)
      return booking.id
    }
    return -1
  }

  roomOf(bookingId: number): number {
    return this.live.get(bookingId)?.room ?? -1
  }

  cancel(bookingId: number): boolean {
    const booking = this.live.get(bookingId)
    if (!booking) return false
    this.live.delete(bookingId)
    this.rooms[booking.room - 1] = this.rooms[booking.room - 1].filter((b) => b.id !== bookingId)
    return true
  }

  bookingsIn(room: number): number[] {
    if (room < 1 || room > this.rooms.length) return []
    return [...this.rooms[room - 1]].sort((a, b) => a.start - b.start).map((b) => b.id)
  }
}
