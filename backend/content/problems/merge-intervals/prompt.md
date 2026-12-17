Given an array of `intervals` where `intervals[i] = [start, end]`, merge every group of overlapping intervals and return the resulting non-overlapping intervals, **sorted by start**.

Intervals that only touch, such as `[1,4]` and `[4,5]`, overlap and must be merged.

## Examples

**Example 1**

- **Input:** `intervals = [[1,3],[2,6],[8,10],[15,18]]`
- **Output:** `[[1,6],[8,10],[15,18]]`
- **Explanation:** `[1,3]` and `[2,6]` overlap and become `[1,6]`.

**Example 2**

- **Input:** `intervals = [[1,4],[4,5]]`
- **Output:** `[[1,5]]`
- **Explanation:** Touching intervals are merged.

**Example 3**

- **Input:** `intervals = [[1,4],[0,4]]`
- **Output:** `[[0,4]]`
- **Explanation:** The input is not sorted.

## Constraints

- `1 <= intervals.length <= 5000`
- `intervals[i].length == 2`, `-10^6 <= start <= end <= 10^6`
- The input is not sorted.
