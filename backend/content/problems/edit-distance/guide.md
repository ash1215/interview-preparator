**Core idea.** 2D DP: `dp[i][j]` is the edit distance between the first `i` characters of `word1` and the first `j` of `word2`. If the characters match take `dp[i-1][j-1]`; otherwise `1 + min(delete, insert, replace)`. Base cases are `i` and `j` against the empty string. O(m x n) time; space reducible to O(n) with two rows. A memoised recursion is equally fine.

**Clarify:** which operations are allowed and their cost; case sensitivity; empty strings; return only the count.

**Hint ladder.**
1. Compare the last characters of both strings: what are your choices?
2. Which sub-problem does each choice (insert, delete, replace) leave behind?
3. What are the answers when one string is empty?

**Pitfalls.** Wrong base cases; confusing which dimension corresponds to insert vs delete; the off-by-one between string indices and table indices; plain recursion without memo.

**Follow-ups.** Recover the actual sequence of edits. Reduce space to O(min(m, n)). Different costs per operation. Only allow insertions and deletions (relation to LCS).

**Signals.** Strong: explains each transition in terms of the three operations and verifies on `horse` / `ros` by hand.
