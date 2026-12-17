import java.util.*;

public class TicketBooking {
    private final int seats;
    private final String[] owners;

    public TicketBooking(int seats) {
        this.seats = seats;
        this.owners = new String[seats + 1];
    }

    public synchronized boolean book(String user, int seat) {
        if (user == null || user.isBlank() || seat < 1 || seat > seats || owners[seat] != null) return false;
        owners[seat] = user;
        return true;
    }

    public synchronized boolean cancel(String user, int seat) {
        if (seat < 1 || seat > seats || user == null || !user.equals(owners[seat])) return false;
        owners[seat] = null;
        return true;
    }

    public synchronized String owner(int seat) {
        if (seat < 1 || seat > seats || owners[seat] == null) return "";
        return owners[seat];
    }

    public synchronized int available() {
        int free = 0;
        for (int i = 1; i <= seats; i++) if (owners[i] == null) free++;
        return free;
    }

    public synchronized int[] seatsOf(String user) {
        List<Integer> held = new ArrayList<>();
        for (int i = 1; i <= seats; i++) if (user.equals(owners[i])) held.add(i);
        int[] out = new int[held.size()];
        for (int i = 0; i < out.length; i++) out[i] = held.get(i);
        return out;
    }
}
