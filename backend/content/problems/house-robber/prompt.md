You are planning to rob houses along a street. `nums[i]` is the amount of money in house `i`. Adjacent houses have connected alarms: robbing **two adjacent houses** on the same night triggers the police.

Return the **maximum amount** you can rob without robbing two adjacent houses.

## Examples

**Example 1**

- **Input:** `nums = [1,2,3,1]`
- **Output:** `4`
- **Explanation:** Rob houses 0 and 2: `1 + 3`.

**Example 2**

- **Input:** `nums = [2,7,9,3,1]`
- **Output:** `12`
- **Explanation:** Rob houses 0, 2 and 4: `2 + 9 + 1`.

**Example 3**

- **Input:** `nums = [2,1,1,2]`
- **Output:** `4`
- **Explanation:** Rob the first and the last: `2 + 2`.

## Constraints

- `1 <= nums.length <= 20000`
- `0 <= nums[i] <= 10000`
