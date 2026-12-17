export class Bank {
  private readonly balances: number[]

  constructor(accounts: number, opening: number) {
    this.balances = new Array<number>(accounts).fill(opening)
  }

  private valid(account: number): boolean {
    return account >= 0 && account < this.balances.length
  }

  transfer(source: number, target: number, amount: number): boolean {
    if (!this.valid(source) || !this.valid(target) || source === target || amount <= 0) return false
    if (this.balances[source] < amount) return false
    this.balances[source] -= amount
    this.balances[target] += amount
    return true
  }

  balance(account: number): number {
    return this.valid(account) ? this.balances[account] : -1
  }

  total(): number {
    return this.balances.reduce((a, b) => a + b, 0)
  }
}
