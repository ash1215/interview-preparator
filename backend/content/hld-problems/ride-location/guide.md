**Numbers to give when asked.** 1M drivers online at peak, one update every 4 seconds (250k writes/s). 200k ride requests per minute at peak globally. Matching should answer in under 1 second. The rider map refreshes every 2-4 seconds. Only the latest position matters; history is kept for 30 days for support and analytics.

**Expected components.** Gateway with persistent connections (WebSocket or MQTT); location ingestion service; an in-memory geospatial index (geohash, S2 or H3 cells) holding only the latest position per driver; a matching service; a trip service that owns the trip state machine; a stream for history and analytics; a push channel to the rider.

**Key trade-offs.** Index by cell id with a sharded in-memory store vs a database with a spatial index (write rate decides). Cell size and boundary effects (query the neighbouring cells). Consistency of a driver being offered two trips at once: a short lock or a conditional state change in one place. Pull vs push for rider map updates.

**Estimation.** 250k writes/s of about 100 bytes is 25 MB/s of ingestion; the live index is about 1M entries, which fits in memory on a few nodes.

**Strong signals.** Treats the latest location as an overwrite, not a history; shards by geography; discusses the double-booking race and picks an owner for trip state; handles a node loss by rebuilding the index from the next round of updates.

**Pitfalls.** Writing every update to a durable database synchronously; scanning all drivers for a match; no story for a driver whose phone loses signal (stale entries and expiry).

**Hint ladder.**
1. Which of the data is only useful for a few seconds?
2. How do you find drivers near a point without comparing against every driver?
3. What stops two riders being matched to the same driver?

**Deep dives by area.** Partitioning: cells as shard keys, hot downtown areas, resharding. Consensus: one owner per trip, optimistic state transitions. Fault tolerance: loss of an index shard, regional failover.

**Follow-ups.** Surge pricing inputs; ETA computation; pooling riders.
