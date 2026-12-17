You are given coin denominations `coins` and a total `amount`. Return the **fewest number of coins** needed to make up that amount, or `-1` if it cannot be made. You have an unlimited supply of each coin.

## Examples

**Example 1**

- **Input:** `coins = [1,2,5], amount = 11`
- **Output:** `3`
- **Explanation:** `11 = 5 + 5 + 1`.

**Example 2**

- **Input:** `coins = [2], amount = 3`
- **Output:** `-1`

**Example 3**

- **Input:** `coins = [1], amount = 0`
- **Output:** `0`
- **Explanation:** Zero coins make the amount 0.

## Constraints

- `1 <= coins.length <= 12`
- `1 <= coins[i] <= 100000`
- `0 <= amount <= 10000`
