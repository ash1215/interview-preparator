import java.util.*;

public class TtlStore {
    private static final class Entry {
        final String value;
        final long deadline; // Long.MAX_VALUE when it never expires

        Entry(String value, long deadline) {
            this.value = value;
            this.deadline = deadline;
        }
    }

    private final Map<String, Entry> entries = new HashMap<>();

    public synchronized void put(String key, String value, int ttlMs, int nowMs) {
        long deadline = ttlMs <= 0 ? Long.MAX_VALUE : (long) nowMs + ttlMs;
        entries.put(key, new Entry(value, deadline));
    }

    public synchronized String get(String key, int nowMs) {
        Entry e = entries.get(key);
        if (e == null) return "";
        if (nowMs >= e.deadline) {
            entries.remove(key);
            return "";
        }
        return e.value;
    }

    public synchronized boolean remove(String key, int nowMs) {
        Entry e = entries.remove(key);
        return e != null && nowMs < e.deadline;
    }

    public synchronized int count(int nowMs) {
        entries.values().removeIf(e -> nowMs >= e.deadline);
        return entries.size();
    }

    public synchronized String[] keys(int nowMs) {
        entries.values().removeIf(e -> nowMs >= e.deadline);
        String[] out = entries.keySet().toArray(new String[0]);
        Arrays.sort(out);
        return out;
    }
}
