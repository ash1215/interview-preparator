**Numbers to give when asked.** 10,000 hosts, each emitting 500 series every 10 seconds, so about 500k data points per second. Retention: 15 days at full resolution, 13 months downsampled. Dashboards query the last few hours; alert rules run every minute over thousands of rules. Query p99 under 1 s for a 6-hour window.

**Expected components.** Agents or SDKs; a collection tier (push or pull); a buffering queue (Kafka-like) to absorb bursts; stream processors for validation and pre-aggregation; a time-series store partitioned by series and time; a downsampling job; a query service with a cache; an alert evaluator reading from the store or the stream; a notification service with deduplication and escalation.

**Key trade-offs.** Push vs pull. Storage layout: series id plus time-ordered blocks, delta-of-delta and XOR compression. High-cardinality labels (the main way to break the system). Downsampling rules and what is lost. Alerting from the stream (fast, stateful) vs from the store (simple, delayed).

**Estimation.** 500k points/s at about 16 bytes raw is 8 MB/s, about 700 GB/day uncompressed; compression to about 1.5 bytes per point brings it to about 65 GB/day.

**Strong signals.** Names cardinality as the threat and proposes limits; separates ingestion from query so a slow query cannot drop data; designs alerts so the alerting path survives when the main store is down.

**Pitfalls.** A relational database for time series; no back-pressure on ingestion; alert storms with no grouping; forgetting that the monitoring system must outlive what it monitors.

**Hint ladder.**
1. What does the data look like, and how does that change how you store it?
2. What happens to the system when a service starts emitting a new label for every request id?
3. How do you make sure an alert still fires when part of your own pipeline is down?

**Deep dives by area.** Messaging: partition by series hash, ordering within a series, replay. Partitioning: time and series sharding, hot shards. Observability: monitoring the monitor, a separate small watchdog path.

**Follow-ups.** Anomaly detection; multi-tenant quotas; cross-region queries.
