**Core idea.** Sliding window with a map from character to its last index; when the current character was seen inside the window, move the left edge past that index. O(n) time, O(alphabet) space. Brute force over all substrings is O(n^2) to O(n^3).

**Clarify:** substring vs subsequence; character set; empty string; case sensitivity; return length or the substring.

**Hint ladder.**
1. What does a valid window look like, and when does it stop being valid?
2. When you meet a repeat, how far must the left edge move?
3. Could a stale index (from before the window) fool you?

**Pitfalls.** Moving the left edge backwards (`"abba"`); using `last[ch] + 1` without checking the index is inside the window; confusing the window length formula (`i - start + 1`).

**Follow-ups.** Return the substring itself. At most `k` distinct characters. Unicode input and what changes. Compare map vs array of 128 entries.

**Signals.** Strong: states the window invariant and tests `"abba"`, which breaks the common bug.
