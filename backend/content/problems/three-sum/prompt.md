Given an integer array `nums`, return all **unique** triplets `[nums[i], nums[j], nums[k]]` with `i`, `j` and `k` all different and `nums[i] + nums[j] + nums[k] == 0`.

The answer must not contain duplicate triplets. The order of the triplets, and the order inside a triplet, does not matter.

## Examples

**Example 1**

- **Input:** `nums = [-1,0,1,2,-1,-4]`
- **Output:** `[[-1,-1,2],[-1,0,1]]`
- **Explanation:** `[-1,0,1]` and `[-1,-1,2]` are the only distinct triplets.

**Example 2**

- **Input:** `nums = [0,1,1]`
- **Output:** `[]`
- **Explanation:** No three numbers add up to zero.

**Example 3**

- **Input:** `nums = [0,0,0]`
- **Output:** `[[0,0,0]]`

## Constraints

- `3 <= nums.length <= 1500`
- `-10^5 <= nums[i] <= 10^5`
