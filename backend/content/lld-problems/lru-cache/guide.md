**Core idea.** A hash map for O(1) lookup plus a doubly linked list (or an insertion-ordered map) for O(1) recency updates: move to the front on every read or write, drop from the tail on overflow. In Java `LinkedHashMap(accessOrder=true)` with `removeEldestEntry` is a legitimate shortcut, but a strong candidate can also build the list by hand and says why.

**Requirements to reveal only when asked.** Keys and values are ints; a miss returns -1; `put` of an existing key updates and refreshes it; capacity is at least 1; `get` also counts as a use; `keys()` shows the order. Many threads call `get` and `put` at once.

**Strong signals.** Names both structures and why both are needed. Notes that `get` mutates the order, so even reads need the lock. Chooses a single lock first and discusses striping/sharding only as a follow-up. Separates the eviction policy from the storage (an interface) when the twist arrives.

**Pitfalls.** A concurrent map plus an unguarded list (the two disagree); locking only `put`; `get` that reads under a read lock but then reorders; forgetting to update the order on an existing-key `put`; eviction that removes before inserting so size dips below capacity.

**Hint ladder.**
1. What must be O(1) and which structure gives each part?
2. Which operations change the recency order?
3. Which two structures must always agree, and what keeps them together under concurrent calls?

**Twist (extensibility).** Make the eviction policy pluggable (LFU, FIFO, TTL), or add entry expiry, or add a loader callback on miss. A good design pulls the policy out behind an interface so the cache class does not change.

**Follow-ups.** Sharding to cut contention; a write-through or write-back store behind the cache; cache stampede on a hot miss.
