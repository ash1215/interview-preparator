import threading
import time
from typing import Dict, List, Tuple


# Not thread-safe: a room is checked and then written in two steps with nothing guarding them.
class RoomScheduler:
    def __init__(self, rooms: int) -> None:
        self._rooms: List[List[Tuple[int, int, int]]] = [[] for _ in range(rooms)]
        self._live: Dict[int, Tuple[int, int, int]] = {}
        self._next_id = 1

    @staticmethod
    def _free(room: List[Tuple[int, int, int]], start: int, end: int) -> bool:
        return all(not (start < b[1] and b[0] < end) for b in room)

    def book(self, start: int, end: int) -> int:
        if start >= end:
            return -1
        for index, room in enumerate(self._rooms):
            if not self._free(room, start, end):
                continue
            time.sleep(0)
            booking_id = self._next_id
            self._next_id += 1
            room.append((start, end, booking_id))
            self._live[booking_id] = (index, start, end)
            return booking_id
        return -1

    def room_of(self, booking_id: int) -> int:
        entry = self._live.get(booking_id)
        return -1 if entry is None else entry[0] + 1

    def cancel(self, booking_id: int) -> bool:
        entry = self._live.pop(booking_id, None)
        if entry is None:
            return False
        index, start, end = entry
        self._rooms[index].remove((start, end, booking_id))
        return True

    def bookings_in(self, room: int) -> List[int]:
        if room < 1 or room > len(self._rooms):
            return []
        return [b[2] for b in sorted(self._rooms[room - 1])]
