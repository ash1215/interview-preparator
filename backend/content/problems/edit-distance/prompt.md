Given two strings `word1` and `word2`, return the **minimum number of operations** needed to turn `word1` into `word2`.

You may use three operations on a word: **insert** a character, **delete** a character, or **replace** a character.

## Examples

**Example 1**

- **Input:** `word1 = "horse", word2 = "ros"`
- **Output:** `3`
- **Explanation:** `horse -> rorse -> rose -> ros`.

**Example 2**

- **Input:** `word1 = "intention", word2 = "execution"`
- **Output:** `5`

**Example 3**

- **Input:** `word1 = "", word2 = "a"`
- **Output:** `1`
- **Explanation:** One insertion.

## Constraints

- `0 <= word1.length, word2.length <= 500`
- Both strings consist of lowercase English letters.
