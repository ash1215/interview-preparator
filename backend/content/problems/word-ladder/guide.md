**Core idea.** Shortest path in an implicit graph where words are nodes and one-letter differences are edges: BFS from `beginWord`. Generate neighbours either by trying all 26 letters per position (O(N x L x 26)) or through wildcard buckets such as `h*t`. Bidirectional BFS is the usual optimization.

**Clarify:** is `beginWord` in the list; count words or transitions (words); are words unique; all the same length; return 0 when unreachable.

**Hint ladder.**
1. What are the nodes, what are the edges?
2. Which algorithm finds the shortest path in an unweighted graph?
3. Comparing every pair of words is O(N^2 x L); how can you generate neighbours without scanning the list?

**Pitfalls.** Off-by-one between words and edges; not marking visited when enqueuing (exponential blow-up); forgetting that `endWord` must be in the list; mutating the shared word list.

**Follow-ups.** Return all shortest sequences (Word Ladder II). Bidirectional BFS and why it helps. Dictionary too large for memory.

**Signals.** Strong: frames it as BFS before writing code, discusses neighbour-generation cost and visited-on-enqueue.
