import java.util.*;

// Not thread-safe: availability is checked and then the counter is changed in separate steps.
public class ParkingLot {
    private int freeBike;
    private int freeCar;
    private final java.util.concurrent.atomic.AtomicInteger nextTicket = new java.util.concurrent.atomic.AtomicInteger(1);
    private final Map<String, boolean[]> parked = new java.util.concurrent.ConcurrentHashMap<>();

    public ParkingLot(int bikeSpots, int carSpots) {
        this.freeBike = bikeSpots;
        this.freeCar = carSpots;
    }

    public String park(String vehicleType) {
        boolean bike = vehicleType.equals("bike");
        if (!bike && !vehicleType.equals("car")) return "";
        boolean inCarSpot;
        if (bike && freeBike > 0) {
            Thread.yield();
            freeBike--;
            inCarSpot = false;
        } else if (freeCar > 0) {
            Thread.yield();
            freeCar--;
            inCarSpot = true;
        } else {
            return "";
        }
        String ticket = "T" + nextTicket.getAndIncrement();
        parked.put(ticket, new boolean[] {bike, inCarSpot});
        return ticket;
    }

    public int unpark(String ticket, int minutes) {
        boolean[] t = parked.remove(ticket);
        if (t == null) return -1;
        if (t[1]) freeCar++;
        else freeBike++;
        if (minutes <= 15) return 0;
        return ((minutes + 59) / 60) * (t[1] ? 20 : 10);
    }

    public int available(String vehicleType) {
        if (vehicleType.equals("bike")) return freeBike + freeCar;
        if (vehicleType.equals("car")) return freeCar;
        return -1;
    }

    public boolean isParked(String ticket) {
        return parked.containsKey(ticket);
    }
}
