**Numbers to give when asked.** 100 TB of data, 1M operations per second, values up to 1 MB (typical 1 KB), 5 ms p99 reads, tolerate loss of a node or a whole rack without losing acknowledged writes. Teams want tunable consistency.

**Expected components.** Consistent hashing with virtual nodes (or range partitioning with a directory); replication to N nodes; a coordinator (any node) that routes requests; a storage engine (LSM tree with a write-ahead log, memtable, SSTables, compaction, bloom filters); failure detection with gossip; hinted handoff and anti-entropy repair (Merkle trees); optionally a consensus group per partition for strong consistency; a client library with retries and routing.

**Key trade-offs.** Dynamo style (leaderless, quorum reads and writes with R+W>N, sloppy quorum, vector clocks or last-writer-wins) vs a leader per partition with consensus (Raft; strong consistency; leader failover). CAP and PACELC stated with the actual choice. LSM write speed vs read amplification.

**Strong signals.** States the consistency model before the architecture; explains how adding a node moves only a fraction of the keys; explains read repair and what happens to a write when a replica is down; talks about compaction cost.

**Pitfalls.** Hashing keys with a plain modulo so adding a node reshuffles everything; claiming consistency and availability both with no trade-off; ignoring the hot key.

**Hint ladder.**
1. When a node is added, how many keys have to move?
2. A replica is down during a write. What does the client see, and what does the cluster do afterwards?
3. Two clients write the same key at the same time on different replicas. What is the final value?

**Deep dives by area.** Partitioning: virtual nodes, rebalancing, hot keys. Consensus: quorums vs Raft, leader election, split brain. Fault tolerance: rack awareness for replica placement, repair, backups.

**Follow-ups.** Secondary indexes; transactions across keys; multi-region replication; TTLs.
