import time
from typing import List


# Not thread-safe: the check and the write are separate steps and nothing guards them.
class TicketBooking:
    def __init__(self, seats: int) -> None:
        self._seats = seats
        self._owners = {}

    def book(self, user: str, seat: int) -> bool:
        if not user or not user.strip() or seat < 1 or seat > self._seats or seat in self._owners:
            return False
        time.sleep(0)
        self._owners[seat] = user
        return True

    def cancel(self, user: str, seat: int) -> bool:
        if self._owners.get(seat) != user:
            return False
        del self._owners[seat]
        return True

    def owner(self, seat: int) -> str:
        return self._owners.get(seat, "")

    def available(self) -> int:
        return self._seats - len(self._owners)

    def seats_of(self, user: str) -> List[int]:
        return sorted(s for s, u in self._owners.items() if u == user)
