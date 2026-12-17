You are given an **undirected tree** with `n` nodes labelled `0` to `n - 1`, described by its `n - 1` edges. The **diameter** of a tree is the number of **edges** on the longest path between any two nodes.

Return the diameter. A tree with a single node (no edges) has diameter `0`.

## Examples

**Example 1**

- **Input:** `edges = [[0,1],[0,2]]`
- **Output:** `2`
- **Explanation:** The path `1 - 0 - 2`.

**Example 2**

- **Input:** `edges = [[0,1],[1,2],[2,3],[1,4],[4,5]]`
- **Output:** `4`
- **Explanation:** The path `3 - 2 - 1 - 4 - 5`.

**Example 3**

- **Input:** `edges = []`
- **Output:** `0`
- **Explanation:** A single node.

## Constraints

- `0 <= edges.length <= 2999` (so `1 <= n <= 3000`)
- `edges[i] = [a, b]` with `0 <= a, b < n`
- The edges form a tree.
