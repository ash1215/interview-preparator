There are `numCourses` courses labelled `0` to `numCourses - 1`. Each entry `[a, b]` in `prerequisites` means you must take course `b` **before** course `a`.

Return `true` if it is possible to finish all courses, otherwise `false`.

## Examples

**Example 1**

- **Input:** `numCourses = 2, prerequisites = [[1,0]]`
- **Output:** `true`
- **Explanation:** Take course 0, then course 1.

**Example 2**

- **Input:** `numCourses = 2, prerequisites = [[1,0],[0,1]]`
- **Output:** `false`
- **Explanation:** Each course needs the other first: a cycle.

## Constraints

- `1 <= numCourses <= 3000`
- `0 <= prerequisites.length <= 6000`
- All pairs are distinct and `a != b`.
