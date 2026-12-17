**Numbers to give when asked.** 100M new links per month, reads are 100x writes (about 4,000 redirects per second on average, 3x that at peak). Links never expire by default; optional custom aliases and an expiry date. Redirect latency under 50 ms at p99. 5 years of retention.

**Expected components.** API service for create and redirect, a key-generation strategy (counter with base62, pre-generated key ranges handed to app servers, or hash with collision check), a key-value store for `short -> long`, a cache in front of reads, a CDN or edge for hot links, analytics via an async event stream.

**Key trade-offs.** Hash vs counter vs pre-generated ranges (collisions, predictability, coordination). 301 vs 302 (cacheability vs counting clicks). SQL vs NoSQL: access is by key only, so a partitioned KV store fits. Cache hit rate: the head of the distribution is very hot.

**Estimation.** 100M x 12 = 1.2B links in 10 years; at about 500 bytes per record that is about 600 GB, so storage is easy; the read QPS and the cache are the real design driver.

**Strong signals.** Separates the write path and the read path; sizes the key length (7 base62 characters give about 3.5 trillion keys); handles a hot key; says how click analytics stay off the redirect path.

**Pitfalls.** One global counter as a single point of failure; random hashes with no collision handling; storing clicks synchronously in the redirect path; ignoring abuse (malware links, rate limits).

**Hint ladder.**
1. How many reads and writes per second, and which one decides the design?
2. How does a short key get chosen so two servers never pick the same one?
3. What happens to a link that suddenly goes viral?

**Deep dives by area.** Partitioning: shard the KV store by key hash, why range partitioning would be skewed. Caching: LRU with TTL, negative caching for missing keys. Fault tolerance: replicas, what happens when the key generator dies.

**Follow-ups.** Per-user link lists and deletion; expiry cleanup; geo-routing; blocking malicious URLs.
