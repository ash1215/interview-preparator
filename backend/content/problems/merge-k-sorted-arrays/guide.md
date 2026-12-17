**Core idea.** A min-heap holds the current head of each array; pop the smallest, push that array's next element. O(N log k) for `N` total elements. Alternatives: divide and conquer pairwise merging (also O(N log k)); concatenate and sort (O(N log N), a fine first answer to improve on).

**Clarify:** empty arrays; duplicates; may the inputs be modified; return a new array.

**Hint ladder.**
1. How do you merge two sorted arrays? What does that cost for `k`, one after another?
2. At any moment, which `k` values compete for the next output position?
3. What structure gives the minimum of `k` values cheaply, and what do you push after a pop?

**Pitfalls.** Seeding the heap with empty arrays (index error); comparing arrays instead of values on ties; merging one by one left-to-right (O(N k)); losing the array index in the heap entry.

**Follow-ups.** Merge `k` sorted linked lists. Streams that do not fit in memory (external merge). The k-th smallest across the arrays without merging.

**Signals.** Strong: derives O(N log k) by describing the heap contents, and discusses pairwise merging as the alternative.
