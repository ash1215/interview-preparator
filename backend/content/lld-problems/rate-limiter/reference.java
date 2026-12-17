import java.util.*;

public class RateLimiter {
    private final int limit;
    private final int windowMs;
    private final Map<String, ArrayDeque<Integer>> log = new HashMap<>();

    public RateLimiter(int limit, int windowMs) {
        this.limit = limit;
        this.windowMs = windowMs;
    }

    private void expire(ArrayDeque<Integer> times, int nowMs) {
        while (!times.isEmpty() && nowMs - times.peekFirst() >= windowMs) times.pollFirst();
    }

    public synchronized boolean allow(String client, int nowMs) {
        ArrayDeque<Integer> times = log.computeIfAbsent(client, k -> new ArrayDeque<>());
        expire(times, nowMs);
        if (times.size() >= limit) return false;
        times.addLast(nowMs);
        return true;
    }

    public synchronized int remaining(String client, int nowMs) {
        ArrayDeque<Integer> times = log.get(client);
        if (times == null) return limit;
        expire(times, nowMs);
        return Math.max(0, limit - times.size());
    }

    public synchronized void reset(String client) {
        log.remove(client);
    }
}
