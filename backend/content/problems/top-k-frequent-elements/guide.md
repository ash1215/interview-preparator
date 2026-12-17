**Core idea.** Count with a hash map, then pick the `k` largest counts: a min-heap of size `k` (O(n log k)), bucket sort by frequency (O(n)), or quickselect (O(n) average). Sorting all distinct values is O(n log n) and acceptable as a first answer.

**Clarify:** ties (guaranteed unique here); order of the output; is `k` always valid; negative numbers.

**Hint ladder.**
1. What do you need to know about each value before you can rank it?
2. Do you need a full sort of the counts, or only the top `k`?
3. A frequency can be at most `n`: does that suggest another structure?

**Pitfalls.** Heap of size `n` instead of `k`; wrong direction (max vs min heap) so the heap evicts the wrong items; returning counts rather than values; Python's `heapq` is a min-heap.

**Follow-ups.** Stream of numbers with top-k at any time. Ties broken by smallest value. Memory limits (count-min sketch, discuss accuracy). Distributed counting.

**Signals.** Strong: compares heap, bucket and quickselect with their complexities and picks one for a reason.
