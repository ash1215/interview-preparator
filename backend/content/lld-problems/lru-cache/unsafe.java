import java.util.*;

// Not thread-safe: a plain LinkedHashMap shared by every thread, with no lock.
public class LruCache {
    private final int capacity;
    private final LinkedHashMap<Integer, Integer> map = new LinkedHashMap<>();

    public LruCache(int capacity) {
        this.capacity = capacity;
    }

    public int get(int key) {
        Integer value = map.remove(key);
        if (value == null) return -1;
        map.put(key, value);
        return value;
    }

    public void put(int key, int value) {
        map.remove(key);
        map.put(key, value);
        while (map.size() > capacity) {
            Iterator<Integer> oldest = map.keySet().iterator();
            oldest.next();
            oldest.remove();
        }
    }

    public int size() {
        return map.size();
    }

    public int[] keys() {
        int[] out = new int[map.size()];
        int i = out.length;
        for (int key : map.keySet()) out[--i] = key;
        return out;
    }
}
