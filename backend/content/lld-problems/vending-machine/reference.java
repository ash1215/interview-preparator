import java.util.*;

public class VendingMachine {
    private static final class Slot {
        int price;
        int quantity;
    }

    private final Map<String, Slot> slots = new HashMap<>();
    private int credit = 0;

    public void addItem(String code, int priceCents, int quantity) {
        Slot slot = slots.computeIfAbsent(code, k -> new Slot());
        slot.price = priceCents;
        slot.quantity += quantity;
    }

    public int insert(int cents) {
        if (cents != 5 && cents != 10 && cents != 25 && cents != 100) return -1;
        credit += cents;
        return credit;
    }

    public String select(String code) {
        Slot slot = slots.get(code);
        if (slot == null) return "UNKNOWN_ITEM";
        if (slot.quantity == 0) return "SOLD_OUT";
        if (credit < slot.price) return "INSERT_MORE";
        credit -= slot.price;
        slot.quantity--;
        return "DISPENSED";
    }

    public int refund() {
        int back = credit;
        credit = 0;
        return back;
    }

    public int credit() {
        return credit;
    }

    public int stock(String code) {
        Slot slot = slots.get(code);
        return slot == null ? -1 : slot.quantity;
    }
}
