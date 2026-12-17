import threading
import time


# Not safe: each account is locked in the order the arguments come, so two opposite transfers
# can each hold one lock and wait for the other (a deadlock).
class Bank:
    def __init__(self, accounts: int, opening: int) -> None:
        self._balances = [opening] * accounts
        self._locks = [threading.Lock() for _ in range(accounts)]

    def _valid(self, account: int) -> bool:
        return 0 <= account < len(self._balances)

    def transfer(self, source: int, target: int, amount: int) -> bool:
        if not self._valid(source) or not self._valid(target) or source == target or amount <= 0:
            return False
        with self._locks[source]:
            time.sleep(0.001)
            with self._locks[target]:
                if self._balances[source] < amount:
                    return False
                self._balances[source] -= amount
                self._balances[target] += amount
                return True

    def balance(self, account: int) -> int:
        if not self._valid(account):
            return -1
        return self._balances[account]

    def total(self) -> int:
        return sum(self._balances)
