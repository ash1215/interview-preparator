**Core idea.** Positive numbers make the window monotonic: grow the right edge until the sum reaches the target, then shrink from the left while it still does, recording the length. O(n) time, O(1) space. A prefix-sum plus binary search solution is O(n log n) and also valid; brute force is O(n^2).

**Clarify:** are all numbers positive (this is what makes two pointers valid); what to return if nothing works; may `target` exceed the total.

**Hint ladder.**
1. Why does the positivity of the numbers matter?
2. When the sum is large enough, can the window get smaller and still be useful?
3. What changes if negatives are allowed?

**Pitfalls.** Returning `len(nums)` instead of `0` when impossible; shrinking only once (use `while`); resetting the sum instead of subtracting.

**Follow-ups.** The O(n log n) binary-search version. Negative numbers (monotonic deque over prefix sums). Return the subarray bounds. Count subarrays with sum at least `target`.

**Signals.** Strong: connects positivity to correctness of the shrink step.
