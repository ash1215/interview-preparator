export class VendingMachine {
  private readonly slots = new Map<string, { price: number; quantity: number }>()
  private balance = 0

  addItem(code: string, priceCents: number, quantity: number): void {
    const slot = this.slots.get(code) ?? { price: 0, quantity: 0 }
    slot.price = priceCents
    slot.quantity += quantity
    this.slots.set(code, slot)
  }

  insert(cents: number): number {
    if (![5, 10, 25, 100].includes(cents)) return -1
    this.balance += cents
    return this.balance
  }

  select(code: string): string {
    const slot = this.slots.get(code)
    if (!slot) return 'UNKNOWN_ITEM'
    if (slot.quantity === 0) return 'SOLD_OUT'
    if (this.balance < slot.price) return 'INSERT_MORE'
    this.balance -= slot.price
    slot.quantity -= 1
    return 'DISPENSED'
  }

  refund(): number {
    const back = this.balance
    this.balance = 0
    return back
  }

  credit(): number {
    return this.balance
  }

  stock(code: string): number {
    return this.slots.get(code)?.quantity ?? -1
  }
}
