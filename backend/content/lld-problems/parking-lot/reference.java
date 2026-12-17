import java.util.*;

public class ParkingLot {
    private static final class Ticket {
        final boolean bike;
        final boolean inCarSpot;

        Ticket(boolean bike, boolean inCarSpot) {
            this.bike = bike;
            this.inCarSpot = inCarSpot;
        }
    }

    private int freeBike;
    private int freeCar;
    private int nextTicket = 1;
    private final Map<String, Ticket> parked = new HashMap<>();
    private final Set<String> used = new HashSet<>();

    public ParkingLot(int bikeSpots, int carSpots) {
        this.freeBike = bikeSpots;
        this.freeCar = carSpots;
    }

    public synchronized String park(String vehicleType) {
        boolean bike = vehicleType.equals("bike");
        if (!bike && !vehicleType.equals("car")) return "";
        boolean inCarSpot;
        if (bike && freeBike > 0) {
            freeBike--;
            inCarSpot = false;
        } else if (freeCar > 0) {
            freeCar--;
            inCarSpot = true;
        } else {
            return "";
        }
        String ticket = "T" + nextTicket++;
        parked.put(ticket, new Ticket(bike, inCarSpot));
        return ticket;
    }

    public synchronized int unpark(String ticket, int minutes) {
        Ticket t = parked.remove(ticket);
        if (t == null) return -1;
        used.add(ticket);
        if (t.inCarSpot) freeCar++;
        else freeBike++;
        int rate = t.inCarSpot ? 20 : 10;
        if (minutes <= 15) return 0;
        int hours = (minutes + 59) / 60;
        return hours * rate;
    }

    public synchronized int available(String vehicleType) {
        if (vehicleType.equals("bike")) return freeBike + freeCar;
        if (vehicleType.equals("car")) return freeCar;
        return -1;
    }

    public synchronized boolean isParked(String ticket) {
        return parked.containsKey(ticket);
    }
}
