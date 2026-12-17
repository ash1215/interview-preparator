**Core idea.** The courses form a directed graph; finishing is possible iff it has no cycle. Kahn's algorithm (BFS on indegree zero, count visited) or DFS with three colours. O(V + E).

**Clarify:** direction of an edge; duplicates; self loops; is the graph connected (no); return an order too (follow-up).

**Hint ladder.**
1. Model it as a graph: what are the nodes and edges?
2. What does a cycle mean for the schedule?
3. Can you detect a cycle by repeatedly removing something?

**Pitfalls.** Reversing the edge direction (harmless for the yes/no answer but breaks the follow-up); DFS without a "currently on stack" state, which flags diamonds as cycles; deep recursion on the 3,000-course chain.

**Follow-ups.** Return a valid order (Course Schedule II). Minimum number of semesters. Add edges online. Parallel courses with a per-semester cap.

**Signals.** Strong: names the cycle-detection equivalence and picks Kahn's for iterative safety.
