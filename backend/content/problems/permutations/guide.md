**Core idea.** Backtracking: build the permutation one position at a time, choosing any unused element, recursing, then undoing the choice. The output has `n!` rows, so O(n x n!) time is optimal. Variants: swap-in-place, or an `used` array.

**Clarify:** distinct elements (yes; duplicates is the follow-up); order of results; size limit.

**Hint ladder.**
1. If you had already fixed the first element, what remains?
2. How do you track what is still available?
3. When do you copy the current path into the result, and why a copy?

**Pitfalls.** Appending the shared `current` list instead of a copy; forgetting to undo (`pop` / `used[i] = False`); generating by repeated insertion and accidentally producing duplicates.

**Follow-ups.** Permutations II with duplicates (sort and skip equal siblings). The next lexicographic permutation. The k-th permutation without generating all. Iterative (Heap's) algorithm.

**Signals.** Strong: draws the decision tree, states time as O(n x n!), and explains the copy.
