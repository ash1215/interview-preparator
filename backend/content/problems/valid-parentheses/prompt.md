Given a string `s` made only of the characters `'('`, `')'`, `'{'`, `'}'`, `'['` and `']'`, decide whether it is valid.

A string is valid when every opening bracket is closed by a bracket of the same type, and brackets are closed in the correct order.

## Examples

**Example 1**

- **Input:** `s = "()"`
- **Output:** `true`

**Example 2**

- **Input:** `s = "()[]{}"`
- **Output:** `true`

**Example 3**

- **Input:** `s = "(]"`
- **Output:** `false`

**Example 4**

- **Input:** `s = "([)]"`
- **Output:** `false`
- **Explanation:** The brackets overlap instead of nesting.

**Example 5**

- **Input:** `s = "{[]}"`
- **Output:** `true`

## Constraints

- `0 <= s.length <= 40000`
- `s` consists only of `()[]{}`.
