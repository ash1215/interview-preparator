Given an array of integers `nums` and an integer `target`, return the indices of the two numbers that add up to `target`.

You may assume that each input has **exactly one solution**, and you may not use the same element twice. Return the two indices in ascending order.

## Examples

**Example 1**

- **Input:** `nums = [2,7,11,15], target = 9`
- **Output:** `[0,1]`
- **Explanation:** `nums[0] + nums[1] == 9`.

**Example 2**

- **Input:** `nums = [3,2,4], target = 6`
- **Output:** `[1,2]`

**Example 3**

- **Input:** `nums = [3,3], target = 6`
- **Output:** `[0,1]`
- **Explanation:** The same value may appear twice, at different indices.

## Constraints

- `2 <= nums.length <= 20000`
- `-10^9 <= nums[i] <= 10^9`
- Exactly one pair adds up to `target`.
