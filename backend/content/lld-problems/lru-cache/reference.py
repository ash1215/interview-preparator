import threading
from collections import OrderedDict
from typing import List


class LruCache:
    def __init__(self, capacity: int) -> None:
        self._capacity = capacity
        self._items: "OrderedDict[int, int]" = OrderedDict()
        self._lock = threading.Lock()

    def get(self, key: int) -> int:
        with self._lock:
            if key not in self._items:
                return -1
            self._items.move_to_end(key)
            return self._items[key]

    def put(self, key: int, value: int) -> None:
        with self._lock:
            self._items[key] = value
            self._items.move_to_end(key)
            while len(self._items) > self._capacity:
                self._items.popitem(last=False)

    def size(self) -> int:
        with self._lock:
            return len(self._items)

    def keys(self) -> List[int]:
        with self._lock:
            return list(reversed(self._items))
