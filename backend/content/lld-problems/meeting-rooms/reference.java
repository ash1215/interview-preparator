import java.util.*;

public class RoomScheduler {
    private static final class Booking {
        final int id, start, end, room;

        Booking(int id, int start, int end, int room) {
            this.id = id;
            this.start = start;
            this.end = end;
            this.room = room;
        }
    }

    private final List<TreeMap<Integer, Booking>> rooms = new ArrayList<>();
    private final Map<Integer, Booking> live = new HashMap<>();
    private int nextId = 1;

    public RoomScheduler(int rooms) {
        for (int i = 0; i < rooms; i++) this.rooms.add(new TreeMap<>());
    }

    private static boolean free(TreeMap<Integer, Booking> room, int start, int end) {
        Map.Entry<Integer, Booking> before = room.floorEntry(start);
        if (before != null && before.getValue().end > start) return false;
        Map.Entry<Integer, Booking> after = room.ceilingEntry(start);
        return after == null || after.getValue().start >= end;
    }

    public synchronized int book(int start, int end) {
        if (start >= end) return -1;
        for (int r = 0; r < rooms.size(); r++) {
            TreeMap<Integer, Booking> room = rooms.get(r);
            if (!free(room, start, end)) continue;
            Booking booking = new Booking(nextId++, start, end, r + 1);
            room.put(start, booking);
            live.put(booking.id, booking);
            return booking.id;
        }
        return -1;
    }

    public synchronized int roomOf(int bookingId) {
        Booking b = live.get(bookingId);
        return b == null ? -1 : b.room;
    }

    public synchronized boolean cancel(int bookingId) {
        Booking b = live.remove(bookingId);
        if (b == null) return false;
        rooms.get(b.room - 1).remove(b.start);
        return true;
    }

    public synchronized int[] bookingsIn(int room) {
        if (room < 1 || room > rooms.size()) return new int[0];
        return rooms.get(room - 1).values().stream().mapToInt(b -> b.id).toArray();
    }
}
