You are given a list of `words` and a list of `queries`. For each query, count how many words **start with** that query. Duplicate words are counted each time they appear.

Return an array with one count per query, in the same order as `queries`. The empty string is a prefix of every word.

## Examples

**Example 1**

- **Input:** `words = ["apple","app","apply","bat","bath"], queries = ["app","ba","c",""]`
- **Output:** `[3,2,0,5]`
- **Explanation:** `apple`, `app` and `apply` start with `app`.

**Example 2**

- **Input:** `words = ["a","a","ab"], queries = ["a","ab","abc"]`
- **Output:** `[3,1,0]`
- **Explanation:** Duplicates count each time.

## Constraints

- `1 <= words.length <= 6000`, `1 <= queries.length <= 6000`
- Every word and query uses lowercase letters and is at most 30 characters long (queries may be empty).
