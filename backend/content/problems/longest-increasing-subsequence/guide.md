**Core idea.** O(n^2) DP (`dp[i] = 1 + max(dp[j])` over `j < i` with `nums[j] < nums[i]`) is the expected first answer for `n <= 2500`. The O(n log n) "patience sorting" solution keeps the smallest tail of an increasing subsequence for each length and binary-searches it; it is the standard follow-up.

**Clarify:** strict vs non-strict; subsequence vs subarray; return the length or the sequence; duplicates.

**Hint ladder.**
1. What does the best subsequence ending at index `i` depend on?
2. Can you improve on checking every earlier index?
3. If you keep the smallest possible tail for each length, what is true about that array?

**Pitfalls.** Treating it as a subarray; using `<=` (non-strict) by mistake; initializing `dp` to 0 instead of 1; replacing with `bisect_right` for the strict version.

**Follow-ups.** Reconstruct one subsequence. Count the number of LIS. Longest non-decreasing. Russian doll envelopes. Why the `tails` array is not itself a valid subsequence.

**Signals.** Strong: proves the `tails` array stays sorted and explains the replace step.
