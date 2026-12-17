**Core idea.** `best[i] = max(best[i-1], best[i-2] + nums[i])`, so only the last two values are needed: O(n) time, O(1) space. The greedy "take the larger of each pair" is wrong (`[2,1,1,2]`).

**Clarify:** adjacent only (not the neighbours of neighbours); can the array be empty; all values non-negative.

**Hint ladder.**
1. At house `i`, what are your two options and what does each leave?
2. What does the answer for house `i` depend on?
3. How many previous answers do you really need to keep?

**Pitfalls.** Greedy picking the maximum; mis-initialising for length 1 or 2; plain recursion without memo.

**Follow-ups.** Houses in a circle (House Robber II). Houses in a binary tree (III). Return which houses were robbed. Non-negative vs negative values.

**Signals.** Strong: writes the recurrence in words first and arrives at the two-variable version without prompting.
