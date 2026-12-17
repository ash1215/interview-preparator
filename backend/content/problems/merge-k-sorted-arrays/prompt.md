You are given `k` arrays, each sorted in **ascending** order. Merge them into one sorted array and return it.

Some of the arrays may be empty.

## Examples

**Example 1**

- **Input:** `arrays = [[1,4,5],[1,3,4],[2,6]]`
- **Output:** `[1,1,2,3,4,4,5,6]`
- **Explanation:** Merging three sorted lists keeps duplicates.

**Example 2**

- **Input:** `arrays = [[]]`
- **Output:** `[]`

**Example 3**

- **Input:** `arrays = [[],[1]]`
- **Output:** `[1]`

## Constraints

- `1 <= k <= 150`
- The total number of elements is at most `6000`.
- `-10^6 <= value <= 10^6`
