Given an integer array `nums`, return the length of the **longest strictly increasing subsequence**.

A subsequence keeps the relative order of elements but may skip elements.

## Examples

**Example 1**

- **Input:** `nums = [10,9,2,5,3,7,101,18]`
- **Output:** `4`
- **Explanation:** One answer is `[2,3,7,101]`.

**Example 2**

- **Input:** `nums = [0,1,0,3,2,3]`
- **Output:** `4`

**Example 3**

- **Input:** `nums = [7,7,7,7,7,7,7]`
- **Output:** `1`
- **Explanation:** Strictly increasing: equal values do not extend it.

## Constraints

- `1 <= nums.length <= 2500`
- `-10^4 <= nums[i] <= 10^4`
