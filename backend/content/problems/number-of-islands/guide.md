**Core idea.** Scan the grid; every unvisited land cell starts a new island, and a DFS/BFS (or union-find) marks the whole island. O(R x C) time and space. Marking visited cells in place by writing `0` is fine if the candidate says they are modifying the input.

**Clarify:** diagonal connectivity (no); may the grid be modified; empty grid; grid dimensions.

**Hint ladder.**
1. What is the smallest sub-problem: "given one land cell, find its island"?
2. How do you avoid counting the same island twice?
3. What are the traversal options, and what are their stack-depth trade-offs?

**Pitfalls.** Checking bounds after indexing; revisiting cells (no visited set); diagonal neighbours; recursion depth on a 60 x 60 all-land grid (3,600 deep) in languages with small default stacks, where BFS or an explicit stack is safer.

**Follow-ups.** Largest island area. Islands that appear dynamically (union-find, "Number of Islands II"). Count distinct island shapes. Very large grid that does not fit in memory.

**Signals.** Strong: discusses recursion depth and picks BFS/iterative DFS on purpose.
