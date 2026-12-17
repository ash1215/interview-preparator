**Core idea.** Bottom-up DP: `best[a] = 1 + min(best[a - c])` over coins `c <= a`. O(amount x coins) time, O(amount) space. Top-down memoisation is equivalent; BFS over amounts also works. The greedy "largest coin first" is wrong (`[1,3,4]`, `6`), which is a good question to ask the candidate.

**Clarify:** unlimited coins; amount 0; unreachable amounts; duplicates in coins; return count or the coins.

**Hint ladder.**
1. Does the greedy approach always work? Find a counter-example.
2. What is the smallest sub-problem, and how does it relate to the amount minus one coin?
3. In what order do you fill the table so dependencies are ready?

**Pitfalls.** Greedy; using `inf` that overflows when adding 1 (in typed languages use `amount + 1`); recursion without memo (exponential); not handling `amount == 0`.

**Follow-ups.** Count the number of ways (Coin Change II). Print one optimal combination. Coins with limited supply. Memory optimization and when it applies.

**Signals.** Strong: refutes greedy with a counter-example, defines the state and recurrence in words before coding.
