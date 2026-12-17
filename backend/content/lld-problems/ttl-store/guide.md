**Core idea.** A map from key to (value, expiry time). Expiry is checked on read (lazy) so a read never returns a stale value; a separate cleanup removes dead entries so memory does not grow. Time is passed in (`nowMs`), so the store has no clock and is easy to test.

**Requirements to reveal only when asked.** Time is injected. `ttlMs <= 0` never expires. Re-putting replaces value and expiry. `count` and `keys` only show live entries; keys are sorted. `remove` returns true when an entry existed in the map, expired or not (lazy cleanup leaves dead entries until touched). A subtle one: after `get` found an expired key, the entry may have been cleaned, so a later `remove` is then false.

**Strong signals.** Chooses lazy expiry plus a cleanup strategy and names the trade-off (a priority queue of expiry times, or a periodic sweep, or cleaning on write). Injects the clock. Keeps expiry logic in one place.

**Pitfalls.** Comparing with `<=` where the deadline is exclusive; forgetting that `put` of an existing key must replace the expiry; `count` that includes dead entries; scanning the whole map for every `get`.

**Hint ladder.**
1. When exactly does an entry stop being readable?
2. Who removes dead entries, and when?
3. How would you test expiry without waiting?

**Twist (extensibility).** Add eviction by size (LRU), or per-key listeners on expiry, or a sliding expiry that renews on read. A good design makes the expiry rule a strategy.

**Follow-ups.** A min-heap of deadlines for efficient cleanup; thread safety; persistence.
