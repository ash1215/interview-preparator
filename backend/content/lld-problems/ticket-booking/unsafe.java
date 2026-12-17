import java.util.*;

// Not thread-safe: the check and the write are separate steps and nothing guards them.
public class TicketBooking {
    private final int seats;
    private final String[] owners;

    public TicketBooking(int seats) {
        this.seats = seats;
        this.owners = new String[seats + 1];
    }

    public boolean book(String user, int seat) {
        if (user == null || user.isBlank() || seat < 1 || seat > seats || owners[seat] != null) return false;
        Thread.yield();
        owners[seat] = user;
        return true;
    }

    public boolean cancel(String user, int seat) {
        if (seat < 1 || seat > seats || user == null || !user.equals(owners[seat])) return false;
        owners[seat] = null;
        return true;
    }

    public String owner(int seat) {
        if (seat < 1 || seat > seats || owners[seat] == null) return "";
        return owners[seat];
    }

    public int available() {
        int free = 0;
        for (int i = 1; i <= seats; i++) if (owners[i] == null) free++;
        return free;
    }

    public int[] seatsOf(String user) {
        List<Integer> held = new ArrayList<>();
        for (int i = 1; i <= seats; i++) if (user.equals(owners[i])) held.add(i);
        int[] out = new int[held.size()];
        for (int i = 0; i < out.length; i++) out[i] = held.get(i);
        return out;
    }
}
