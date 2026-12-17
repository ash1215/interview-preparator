import threading
from typing import Dict, Tuple


class ParkingLot:
    def __init__(self, bike_spots: int, car_spots: int) -> None:
        self._free_bike = bike_spots
        self._free_car = car_spots
        self._next_ticket = 1
        self._parked: Dict[str, Tuple[bool, bool]] = {}  # ticket -> (bike, in car spot)
        self._lock = threading.Lock()

    def park(self, vehicle_type: str) -> str:
        bike = vehicle_type == "bike"
        if not bike and vehicle_type != "car":
            return ""
        with self._lock:
            if bike and self._free_bike > 0:
                self._free_bike -= 1
                in_car_spot = False
            elif self._free_car > 0:
                self._free_car -= 1
                in_car_spot = True
            else:
                return ""
            ticket = f"T{self._next_ticket}"
            self._next_ticket += 1
            self._parked[ticket] = (bike, in_car_spot)
            return ticket

    def unpark(self, ticket: str, minutes: int) -> int:
        with self._lock:
            entry = self._parked.pop(ticket, None)
            if entry is None:
                return -1
            _, in_car_spot = entry
            if in_car_spot:
                self._free_car += 1
            else:
                self._free_bike += 1
        if minutes <= 15:
            return 0
        hours = (minutes + 59) // 60
        return hours * (20 if in_car_spot else 10)

    def available(self, vehicle_type: str) -> int:
        with self._lock:
            if vehicle_type == "bike":
                return self._free_bike + self._free_car
            if vehicle_type == "car":
                return self._free_car
            return -1

    def is_parked(self, ticket: str) -> bool:
        with self._lock:
            return ticket in self._parked
