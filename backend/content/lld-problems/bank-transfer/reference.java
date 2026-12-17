public class Bank {
    private final int[] balances;

    public Bank(int accounts, int opening) {
        balances = new int[accounts];
        java.util.Arrays.fill(balances, opening);
    }

    private boolean valid(int account) {
        return account >= 0 && account < balances.length;
    }

    public synchronized boolean transfer(int source, int target, int amount) {
        if (!valid(source) || !valid(target) || source == target || amount <= 0 || balances[source] < amount) return false;
        balances[source] -= amount;
        balances[target] += amount;
        return true;
    }

    public synchronized int balance(int account) {
        return valid(account) ? balances[account] : -1;
    }

    public synchronized int total() {
        int sum = 0;
        for (int b : balances) sum += b;
        return sum;
    }
}
