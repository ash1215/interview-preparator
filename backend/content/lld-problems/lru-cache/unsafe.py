import time
from collections import OrderedDict
from typing import List


# Not thread-safe: the insert and the eviction check are separate steps and nothing guards them.
class LruCache:
    def __init__(self, capacity: int) -> None:
        self._capacity = capacity
        self._items: "OrderedDict[int, int]" = OrderedDict()

    def get(self, key: int) -> int:
        if key not in self._items:
            return -1
        self._items.move_to_end(key)
        return self._items[key]

    def put(self, key: int, value: int) -> None:
        self._items[key] = value
        self._items.move_to_end(key)
        time.sleep(0)
        if len(self._items) > self._capacity:
            self._items.popitem(last=False)

    def size(self) -> int:
        return len(self._items)

    def keys(self) -> List[int]:
        return list(reversed(self._items))
