**Core idea.** Sort, fix the first number, and run two pointers on the rest; skip equal values after the first number and after each found triplet. O(n^2) time, O(1) extra space besides the output. Brute force O(n^3) fails the 1,500-element test; a hash-set variant is also O(n^2) but needs care with duplicates.

**Clarify:** may the input be modified or sorted; what about fewer than three numbers; are duplicates in the input allowed (yes); do triplets need a particular order.

**Hint ladder.**
1. Reduce it to a problem you know: fix one number, what is left?
2. Why does sorting make duplicates easy to skip?
3. After finding a triplet, which pointer moves, and how do you avoid reporting it again?

**Pitfalls.** Duplicate triplets (not skipping equal neighbours at all three positions); skipping with `nums[i] == nums[i+1]` instead of comparing with the previous one (loses `[-1,-1,2]`); infinite loop after a match; off-by-one in the pointer bounds.

**Follow-ups.** 4Sum and k-Sum (recursion over two pointers). Closest to target. Count the triplets instead of listing them. Input too large to sort in memory.

**Signals.** Strong: argues the duplicate-skipping invariant, tests `[0,0,0,0]` and `[-1,-1,-1,2,2,2]`.
