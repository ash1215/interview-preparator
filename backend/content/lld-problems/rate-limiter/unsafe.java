import java.util.*;

// Not thread-safe: the count and the record are separate steps and nothing guards them.
public class RateLimiter {
    private final int limit;
    private final int windowMs;
    private final Map<String, ArrayDeque<Integer>> log = new java.util.concurrent.ConcurrentHashMap<>();

    public RateLimiter(int limit, int windowMs) {
        this.limit = limit;
        this.windowMs = windowMs;
    }

    private void expire(ArrayDeque<Integer> times, int nowMs) {
        while (!times.isEmpty() && nowMs - times.peekFirst() >= windowMs) times.pollFirst();
    }

    public boolean allow(String client, int nowMs) {
        ArrayDeque<Integer> times = log.computeIfAbsent(client, k -> new ArrayDeque<>());
        synchronized (times) {
            expire(times, nowMs);
            if (times.size() >= limit) return false;
        }
        Thread.yield();
        synchronized (times) {
            times.addLast(nowMs);
        }
        return true;
    }

    public int remaining(String client, int nowMs) {
        ArrayDeque<Integer> times = log.get(client);
        if (times == null) return limit;
        synchronized (times) {
            expire(times, nowMs);
            return Math.max(0, limit - times.size());
        }
    }

    public void reset(String client) {
        log.remove(client);
    }
}
