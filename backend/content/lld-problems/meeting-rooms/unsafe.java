import java.util.*;

// Not thread-safe: a room is checked and then written in two steps with nothing guarding them.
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

    private final List<List<Booking>> rooms = new ArrayList<>();
    private final Map<Integer, Booking> live = new java.util.concurrent.ConcurrentHashMap<>();
    private final java.util.concurrent.atomic.AtomicInteger nextId = new java.util.concurrent.atomic.AtomicInteger(1);

    public RoomScheduler(int rooms) {
        for (int i = 0; i < rooms; i++) this.rooms.add(new java.util.concurrent.CopyOnWriteArrayList<>());
    }

    private static boolean free(List<Booking> room, int start, int end) {
        for (Booking b : room) if (start < b.end && b.start < end) return false;
        return true;
    }

    public int book(int start, int end) {
        if (start >= end) return -1;
        for (int r = 0; r < rooms.size(); r++) {
            List<Booking> room = rooms.get(r);
            if (!free(room, start, end)) continue;
            Thread.yield();
            Booking booking = new Booking(nextId.getAndIncrement(), start, end, r + 1);
            room.add(booking);
            live.put(booking.id, booking);
            return booking.id;
        }
        return -1;
    }

    public int roomOf(int bookingId) {
        Booking b = live.get(bookingId);
        return b == null ? -1 : b.room;
    }

    public boolean cancel(int bookingId) {
        Booking b = live.remove(bookingId);
        if (b == null) return false;
        rooms.get(b.room - 1).remove(b);
        return true;
    }

    public int[] bookingsIn(int room) {
        if (room < 1 || room > rooms.size()) return new int[0];
        List<Booking> copy = new ArrayList<>(rooms.get(room - 1));
        copy.sort(Comparator.comparingInt(b -> b.start));
        return copy.stream().mapToInt(b -> b.id).toArray();
    }
}
