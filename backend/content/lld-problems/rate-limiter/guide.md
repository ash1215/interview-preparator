**Core idea.** Per-client sliding window. The simple correct version keeps a queue of timestamps per client (a sliding window log); a fixed-window counter or a token bucket are other valid answers that the candidate should compare on accuracy, memory and burstiness. Tests use the log semantics: a request at time t counts while `now - t < windowMs`.

**Requirements to reveal only when asked.** Time is passed in (`nowMs`), so the limiter never reads a clock. Refused requests are not recorded. `limit` 0 refuses everything. Many threads call `allow` for the same client at the same moment.

**Strong signals.** Asks which algorithm (fixed window, sliding log, token bucket) and why. Injects time instead of reading the clock (testability). Makes check-and-record atomic per client (one lock per client, or a concurrent map with a compute function), not one global lock around everything without thinking about contention. Evicts old timestamps so memory is bounded.

**Pitfalls.** Check then record as two steps (a burst lets more than `limit` through); a concurrent map with `get` then `put`; unbounded timestamp lists; a global lock held while cleaning every client.

**Hint ladder.**
1. What do you store per client, and when does an entry stop counting?
2. What happens when 50 threads call allow for the same client at once?
3. How would you avoid a global lock?

**Twist (extensibility).** Different limits per client tier (free, paid), or rules per endpoint, or a distributed version where several servers share a Redis counter. A good design puts the limit rule behind an interface and keeps the window store separate.

**Follow-ups.** Token bucket with refill; cleaning idle clients; what changes across several servers.
