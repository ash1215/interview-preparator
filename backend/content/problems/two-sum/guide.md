**Core idea.** One pass with a hash map from value to index: for each `n`, look up `target - n` before inserting `n`. O(n) time, O(n) space. The brute-force O(n^2) pair scan is the expected first answer; it fails the 50,000-element test, which is the cue to move on.

**Clarify (a strong candidate asks):** can the array be empty or have no solution; duplicates; negative numbers; one solution or many; may the same element be used twice; what to return if none.

**Hint ladder.**
1. What is the cost of checking "have I seen the number I need?" with a list? With another structure?
2. For each element, what exactly are you looking for?
3. Can one pass be enough if you insert after the lookup?

**Pitfalls.** Inserting before the lookup (uses the same element twice, breaks `[3,3]`-style cases with target `6` only if done wrongly for a single `3`); returning values instead of indices; sorting and losing indices.

**Follow-ups.** The array is sorted: two pointers in O(1) space. Return all pairs, with duplicates handled. Input arrives as a stream. Very large input that does not fit in memory.

**Signals.** Strong: states the trade-off between time and space unprompted, tests `[3,3]` and negatives while dry-running. Weak: cannot explain why the lookup before insert matters.
