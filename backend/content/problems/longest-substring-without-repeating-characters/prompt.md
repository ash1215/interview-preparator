Given a string `s`, find the length of the **longest substring** that contains no repeated character.

A substring is a contiguous run of characters.

## Examples

**Example 1**

- **Input:** `s = "abcabcbb"`
- **Output:** `3`
- **Explanation:** The answer is `"abc"`.

**Example 2**

- **Input:** `s = "bbbbb"`
- **Output:** `1`
- **Explanation:** The answer is `"b"`.

**Example 3**

- **Input:** `s = "pwwkew"`
- **Output:** `3`
- **Explanation:** The answer is `"wke"`; `"pwke"` is a subsequence, not a substring.

**Example 4**

- **Input:** `s = ""`
- **Output:** `0`

## Constraints

- `0 <= s.length <= 30000`
- `s` consists of English letters, digits, symbols and spaces.
