**Numbers to give when asked.** 300M monthly users, 100M daily. Average user follows 200 accounts; a few celebrities have 50M followers. 2 posts per active user per day on average. Feed read at app open, about 10 times per user per day. Feed should load in under 300 ms. Eventual consistency is fine (a post may take a few seconds to show).

**Expected components.** Post service and post store; social graph store; feed generation (fan-out on write for ordinary users, fan-out on read for celebrities, or a hybrid); per-user feed cache (list of post ids in a sorted set); ranking service; media on object storage behind a CDN; a message queue to run fan-out asynchronously.

**Key trade-offs.** Fan-out on write (fast reads, expensive writes, wasted work for inactive users) vs fan-out on read (cheap writes, slow reads). The celebrity problem and the hybrid. Ranking: chronological vs scored, and where the model runs. Cache size: keep only the latest few hundred ids per user and only for active users.

**Estimation.** 200M posts per day is about 2,300 writes/s; with 200 followers that is about 460k feed inserts/s on average. Feed reads: 1B per day is about 12k/s, peaking at 3x.

**Strong signals.** Raises the celebrity case unprompted; stores ids in the feed and hydrates post content separately; discusses cache warming for returning users; separates ranking from retrieval.

**Pitfalls.** Joining followers and posts in SQL at read time; pushing full post bodies into every feed; no plan for deletes and blocks; no plan when a feed cache is lost.

**Hint ladder.**
1. Where is the work done: at write time or at read time, and what does each cost?
2. What breaks for an account with 50M followers?
3. How do you show a feed to someone who has not opened the app for a month?

**Deep dives by area.** Caching: sorted sets per user, TTL for inactive users. Messaging: queue per fan-out shard, retries and idempotent inserts. Partitioning: shard graph and feeds by user id.

**Follow-ups.** Pagination with a cursor; ads insertion; deleting a post; private accounts.
