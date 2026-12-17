import bisect
import threading
from typing import Dict, List, Tuple


class RoomScheduler:
    def __init__(self, rooms: int) -> None:
        self._rooms: List[List[Tuple[int, int, int]]] = [[] for _ in range(rooms)]  # (start, end, id)
        self._live: Dict[int, Tuple[int, int, int]] = {}  # id -> (room index, start, end)
        self._next_id = 1
        self._lock = threading.Lock()

    @staticmethod
    def _free(room: List[Tuple[int, int, int]], start: int, end: int) -> bool:
        i = bisect.bisect_left(room, (start, -1, -1))
        if i > 0 and room[i - 1][1] > start:
            return False
        return i == len(room) or room[i][0] >= end

    def book(self, start: int, end: int) -> int:
        if start >= end:
            return -1
        with self._lock:
            for index, room in enumerate(self._rooms):
                if not self._free(room, start, end):
                    continue
                booking_id = self._next_id
                self._next_id += 1
                bisect.insort(room, (start, end, booking_id))
                self._live[booking_id] = (index, start, end)
                return booking_id
            return -1

    def room_of(self, booking_id: int) -> int:
        with self._lock:
            entry = self._live.get(booking_id)
            return -1 if entry is None else entry[0] + 1

    def cancel(self, booking_id: int) -> bool:
        with self._lock:
            entry = self._live.pop(booking_id, None)
            if entry is None:
                return False
            index, start, end = entry
            self._rooms[index].remove((start, end, booking_id))
            return True

    def bookings_in(self, room: int) -> List[int]:
        with self._lock:
            if room < 1 or room > len(self._rooms):
                return []
            return [b[2] for b in self._rooms[room - 1]]
