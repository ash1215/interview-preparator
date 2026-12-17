import threading
from collections import deque
from typing import Dict


class RateLimiter:
    def __init__(self, limit: int, window_ms: int) -> None:
        self._limit = limit
        self._window = window_ms
        self._log: Dict[str, deque] = {}
        self._lock = threading.Lock()

    def _expire(self, times: deque, now_ms: int) -> None:
        while times and now_ms - times[0] >= self._window:
            times.popleft()

    def allow(self, client: str, now_ms: int) -> bool:
        with self._lock:
            times = self._log.setdefault(client, deque())
            self._expire(times, now_ms)
            if len(times) >= self._limit:
                return False
            times.append(now_ms)
            return True

    def remaining(self, client: str, now_ms: int) -> int:
        with self._lock:
            times = self._log.get(client)
            if times is None:
                return self._limit
            self._expire(times, now_ms)
            return max(0, self._limit - len(times))

    def reset(self, client: str) -> None:
        with self._lock:
            self._log.pop(client, None)
