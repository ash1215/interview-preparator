**Core idea.** Sort by start; sweep once, extending the last merged interval when the next start is `<=` its end, otherwise start a new one. O(n log n) time, O(n) output.

**Clarify:** are touching intervals merged (yes here); sorted input; empty input; may the input be modified; inclusive ends.

**Hint ladder.**
1. If the intervals were sorted, how would you decide whether two neighbours overlap?
2. What does sorting by start buy you?
3. When extending, take the max of the two ends (not just the new end).

**Pitfalls.** Using `<` instead of `<=` (misses touching); setting the end to the new end rather than the maximum (`[1,10],[2,3]`); mutating shared lists; sorting by end.

**Follow-ups.** Insert a new interval into an already merged list in O(n). Count the minimum number of meeting rooms. Return the total covered length. Streaming intervals.

**Signals.** Strong: explains why the max matters using the nested example, and the sort being the dominant cost.
