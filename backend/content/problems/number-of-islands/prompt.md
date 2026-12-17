You are given a 2D grid of `0` (water) and `1` (land). Count the **islands**.

An island is a maximal group of land cells connected **horizontally or vertically** (not diagonally). You may assume everything outside the grid is water.

## Examples

**Example 1**

- **Input:** `grid = [[1,1,1,1,0],[1,1,0,1,0],[1,1,0,0,0],[0,0,0,0,0]]`
- **Output:** `1`
- **Explanation:** All land cells are connected.

**Example 2**

- **Input:** `grid = [[1,1,0,0,0],[1,1,0,0,0],[0,0,1,0,0],[0,0,0,1,1]]`
- **Output:** `3`
- **Explanation:** Three separate groups.

## Constraints

- `1 <= rows, columns <= 60`
- Every cell is `0` or `1`.
