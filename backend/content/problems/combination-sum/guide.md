**Core idea.** Backtracking over candidates in a fixed order: at each step either take the current candidate again (stay at the same index) or move to the next index. Sorting allows pruning as soon as a candidate exceeds the remaining sum. Fixing the order is what prevents `[2,3]` and `[3,2]` from both appearing.

**Clarify:** reuse allowed (yes); duplicates in `candidates` (no here); is `target` always positive; are combinations compared as multisets.

**Hint ladder.**
1. At each step, what are the decisions?
2. How do you avoid generating the same combination in a different order?
3. When can you stop exploring a branch early?

**Pitfalls.** Restarting the loop at index 0 each call (permutations, not combinations); forgetting to copy `path`; not pruning, causing a time-out on `[2,3]` with target 40; allowing 0 or negative candidates (infinite recursion).

**Follow-ups.** Combination Sum II (each number once, duplicates present). Count combinations only (DP, relation to Coin Change II). Fixed combination size `k`.

**Signals.** Strong: explains the ordering trick as the dedupe mechanism and bounds the search depth by `target / min(candidates)`.
