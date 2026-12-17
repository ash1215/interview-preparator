import threading
from typing import List


class TicketBooking:
    def __init__(self, seats: int) -> None:
        self._seats = seats
        self._owners = {}
        self._lock = threading.Lock()

    def book(self, user: str, seat: int) -> bool:
        with self._lock:
            if not user or not user.strip() or seat < 1 or seat > self._seats or seat in self._owners:
                return False
            self._owners[seat] = user
            return True

    def cancel(self, user: str, seat: int) -> bool:
        with self._lock:
            if self._owners.get(seat) != user:
                return False
            del self._owners[seat]
            return True

    def owner(self, seat: int) -> str:
        with self._lock:
            return self._owners.get(seat, "")

    def available(self) -> int:
        with self._lock:
            return self._seats - len(self._owners)

    def seats_of(self, user: str) -> List[int]:
        with self._lock:
            return sorted(s for s, u in self._owners.items() if u == user)
