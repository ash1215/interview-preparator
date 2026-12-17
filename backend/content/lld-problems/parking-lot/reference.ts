export class ParkingLot {
  private freeBike: number
  private freeCar: number
  private nextTicket = 1
  private readonly parked = new Map<string, { bike: boolean; inCarSpot: boolean }>()

  constructor(bikeSpots: number, carSpots: number) {
    this.freeBike = bikeSpots
    this.freeCar = carSpots
  }

  park(vehicleType: string): string {
    const bike = vehicleType === 'bike'
    if (!bike && vehicleType !== 'car') return ''
    let inCarSpot: boolean
    if (bike && this.freeBike > 0) {
      this.freeBike--
      inCarSpot = false
    } else if (this.freeCar > 0) {
      this.freeCar--
      inCarSpot = true
    } else {
      return ''
    }
    const ticket = `T${this.nextTicket++}`
    this.parked.set(ticket, { bike, inCarSpot })
    return ticket
  }

  unpark(ticket: string, minutes: number): number {
    const entry = this.parked.get(ticket)
    if (!entry) return -1
    this.parked.delete(ticket)
    if (entry.inCarSpot) this.freeCar++
    else this.freeBike++
    if (minutes <= 15) return 0
    return Math.ceil(minutes / 60) * (entry.inCarSpot ? 20 : 10)
  }

  available(vehicleType: string): number {
    if (vehicleType === 'bike') return this.freeBike + this.freeCar
    if (vehicleType === 'car') return this.freeCar
    return -1
  }

  isParked(ticket: string): boolean {
    return this.parked.has(ticket)
  }
}
