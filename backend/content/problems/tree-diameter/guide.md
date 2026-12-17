**Core idea.** Two traversals: from any node find the farthest node `u`; from `u` find the farthest distance. That distance is the diameter (O(n)). The alternative is one DFS returning the height of each subtree and updating a global best with `leftHeight + rightHeight` (the standard approach on binary trees).

**Clarify:** edges vs nodes counted; labels contiguous; single node; is the input guaranteed to be a tree (connected, acyclic).

**Hint ladder.**
1. Think about the two ends of the longest path: what can you say about the farthest node from an arbitrary start?
2. Alternatively: for each node, what is the longest path that passes through it as the top?
3. How does your solution behave on a path graph of 3,000 nodes?

**Pitfalls.** Counting nodes instead of edges (off by one); recursion depth on a path graph (3,000 deep) in languages with small stacks; treating edges as directed; building the adjacency list from `n` guessed incorrectly (n = edges + 1).

**Follow-ups.** Return the path itself. Weighted edges (still works with non-negative weights; negative breaks the double-BFS proof). Diameter after adding one edge. Dynamic tree under edge insertions.

**Signals.** Strong: can justify the double-BFS correctness informally, or explains the height-based DP and its depth risk.
