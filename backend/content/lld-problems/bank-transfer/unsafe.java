// Not safe: each account is locked in the order the arguments come, so two opposite transfers
// can each hold one lock and wait for the other (a deadlock).
public class Bank {
    private final int[] balances;
    private final Object[] locks;

    public Bank(int accounts, int opening) {
        balances = new int[accounts];
        locks = new Object[accounts];
        for (int i = 0; i < accounts; i++) {
            balances[i] = opening;
            locks[i] = new Object();
        }
    }

    private boolean valid(int account) {
        return account >= 0 && account < balances.length;
    }

    public boolean transfer(int source, int target, int amount) {
        if (!valid(source) || !valid(target) || source == target || amount <= 0) return false;
        synchronized (locks[source]) {
            Thread.yield();
            synchronized (locks[target]) {
                if (balances[source] < amount) return false;
                balances[source] -= amount;
                balances[target] += amount;
                return true;
            }
        }
    }

    public int balance(int account) {
        if (!valid(account)) return -1;
        synchronized (locks[account]) {
            return balances[account];
        }
    }

    public int total() {
        int sum = 0;
        for (int i = 0; i < balances.length; i++) {
            synchronized (locks[i]) {
                sum += balances[i];
            }
        }
        return sum;
    }
}
