import time
from collections import deque
from typing import Dict


# Not thread-safe: the count and the record are separate steps and nothing guards them.
class RateLimiter:
    def __init__(self, limit: int, window_ms: int) -> None:
        self._limit = limit
        self._window = window_ms
        self._log: Dict[str, deque] = {}

    def _expire(self, times: deque, now_ms: int) -> None:
        while times and now_ms - times[0] >= self._window:
            times.popleft()

    def allow(self, client: str, now_ms: int) -> bool:
        times = self._log.setdefault(client, deque())
        self._expire(times, now_ms)
        if len(times) >= self._limit:
            return False
        time.sleep(0)
        times.append(now_ms)
        return True

    def remaining(self, client: str, now_ms: int) -> int:
        times = self._log.get(client)
        if times is None:
            return self._limit
        self._expire(times, now_ms)
        return max(0, self._limit - len(times))

    def reset(self, client: str) -> None:
        self._log.pop(client, None)
