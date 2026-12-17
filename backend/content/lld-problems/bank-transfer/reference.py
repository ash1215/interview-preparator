import threading


class Bank:
    def __init__(self, accounts: int, opening: int) -> None:
        self._balances = [opening] * accounts
        self._locks = [threading.Lock() for _ in range(accounts)]

    def _valid(self, account: int) -> bool:
        return 0 <= account < len(self._balances)

    def transfer(self, source: int, target: int, amount: int) -> bool:
        if not self._valid(source) or not self._valid(target) or source == target or amount <= 0:
            return False
        first, second = sorted((source, target))
        with self._locks[first]:
            with self._locks[second]:
                if self._balances[source] < amount:
                    return False
                self._balances[source] -= amount
                self._balances[target] += amount
                return True

    def balance(self, account: int) -> int:
        if not self._valid(account):
            return -1
        with self._locks[account]:
            return self._balances[account]

    def total(self) -> int:
        total = 0
        for i, lock in enumerate(self._locks):
            with lock:
                total += self._balances[i]
        return total
