Given an integer array `nums` and an integer `k`, return the `k` **most frequent** elements. You may return the answer in any order.

The test data guarantees that the answer is unique: the `k`-th most frequent element is strictly more frequent than the `(k+1)`-th.

## Examples

**Example 1**

- **Input:** `nums = [1,1,1,2,2,3], k = 2`
- **Output:** `[1,2]`
- **Explanation:** `1` appears three times and `2` twice.

**Example 2**

- **Input:** `nums = [1], k = 1`
- **Output:** `[1]`

**Example 3**

- **Input:** `nums = [4,4,4,3,3,2], k = 1`
- **Output:** `[4]`

## Constraints

- `1 <= nums.length <= 20000`
- `-10^4 <= nums[i] <= 10^4`
- `1 <= k <=` the number of distinct elements
