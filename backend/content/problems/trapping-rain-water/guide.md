**Core idea.** Water above a bar is `min(maxLeft, maxRight) - height`. Three levels of answer: prefix/suffix max arrays in O(n) time and O(n) space, then two pointers moving from the smaller side in O(n) time and O(1) space; a monotonic stack also works. The O(n^2) "scan left and right for every bar" fails the 100,000-bar test.

**Clarify:** bars of width 1; can the array be empty or short; are heights non-negative; return only the total.

**Hint ladder.**
1. For one single bar, what decides how much water sits on it?
2. Can you precompute those two numbers for every bar?
3. Do you need both maxima for every bar, or only the smaller one?

**Pitfalls.** Taking `max` of the sides instead of `min`; negative contributions (forgetting to update the running maximum first); two-pointer logic moving the wrong pointer.

**Follow-ups.** Explain the two-pointer invariant. The 2D version (trapping rain water II, priority queue). Streaming bars.

**Signals.** Strong: derives the formula for one bar before coding, then optimizes space unprompted.
