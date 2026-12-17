from typing import Dict, List


class VendingMachine:
    def __init__(self) -> None:
        self._slots: Dict[str, List[int]] = {}  # code -> [price, quantity]
        self._credit = 0

    def add_item(self, code: str, price_cents: int, quantity: int) -> None:
        slot = self._slots.setdefault(code, [0, 0])
        slot[0] = price_cents
        slot[1] += quantity

    def insert(self, cents: int) -> int:
        if cents not in (5, 10, 25, 100):
            return -1
        self._credit += cents
        return self._credit

    def select(self, code: str) -> str:
        slot = self._slots.get(code)
        if slot is None:
            return "UNKNOWN_ITEM"
        if slot[1] == 0:
            return "SOLD_OUT"
        if self._credit < slot[0]:
            return "INSERT_MORE"
        self._credit -= slot[0]
        slot[1] -= 1
        return "DISPENSED"

    def refund(self) -> int:
        back = self._credit
        self._credit = 0
        return back

    def credit(self) -> int:
        return self._credit

    def stock(self, code: str) -> int:
        slot = self._slots.get(code)
        return -1 if slot is None else slot[1]
