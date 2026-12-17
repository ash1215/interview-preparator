import threading
from typing import Dict, List, Tuple


class TtlStore:
    def __init__(self) -> None:
        self._entries: Dict[str, Tuple[str, float]] = {}
        self._lock = threading.Lock()

    def put(self, key: str, value: str, ttl_ms: int, now_ms: int) -> None:
        deadline = float("inf") if ttl_ms <= 0 else now_ms + ttl_ms
        with self._lock:
            self._entries[key] = (value, deadline)

    def get(self, key: str, now_ms: int) -> str:
        with self._lock:
            entry = self._entries.get(key)
            if entry is None:
                return ""
            if now_ms >= entry[1]:
                del self._entries[key]
                return ""
            return entry[0]

    def remove(self, key: str, now_ms: int) -> bool:
        with self._lock:
            entry = self._entries.pop(key, None)
            return entry is not None and now_ms < entry[1]

    def _sweep(self, now_ms: int) -> None:
        for key in [k for k, (_, deadline) in self._entries.items() if now_ms >= deadline]:
            del self._entries[key]

    def count(self, now_ms: int) -> int:
        with self._lock:
            self._sweep(now_ms)
            return len(self._entries)

    def keys(self, now_ms: int) -> List[str]:
        with self._lock:
            self._sweep(now_ms)
            return sorted(self._entries)
