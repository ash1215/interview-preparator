Given `n` non-negative integers `height` representing an elevation map where each bar has width `1`, compute how much water it can trap after raining.

## Examples

**Example 1**

- **Input:** `height = [0,1,0,2,1,0,1,3,2,1,2,1]`
- **Output:** `6`
- **Explanation:** Six units of water are trapped between the bars.

**Example 2**

- **Input:** `height = [4,2,0,3,2,5]`
- **Output:** `9`

**Example 3**

- **Input:** `height = [3]`
- **Output:** `0`
- **Explanation:** One bar holds nothing.

## Constraints

- `1 <= height.length <= 20000`
- `0 <= height[i] <= 100000`
