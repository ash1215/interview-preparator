**Numbers to give when asked.** 100M users, 10 PB total, average 1 GB per user, files up to 50 GB. 10M active devices online; a typical user makes tens of changes per day. Sync latency for small files should be seconds. Durability must be extremely high (no lost files); availability 99.9%.

**Expected components.** Client with a file watcher, a local database of file state, and chunking; block service that stores content-addressed chunks (hash of the content) in object storage; metadata service holding the file tree and chunk lists per version; notification service (long poll or push) that tells devices to sync; sharing and permissions service; background jobs for garbage collection, virus scan and thumbnails.

**Key trade-offs.** Fixed vs content-defined chunking (resilience to inserts at the front). Deduplication across users and its privacy leak. Metadata in a strongly consistent store, blocks in an eventually consistent store. Conflict handling when two devices edit the same file offline: keep both versions as conflicted copies.

**Estimation.** 10 PB with 3x replication or erasure coding at 1.5x. Metadata: about 10 billion chunk records at about 100 bytes is 1 TB, sharded by user.

**Strong signals.** Uploads only changed chunks; commits metadata after all chunks are stored; uses a per-device cursor for change feeds; explains the conflict policy; reaches for erasure coding for cold data.

**Pitfalls.** Uploading whole files for each change; storing files in a database; no plan for a client that crashes mid-upload; global dedup with no thought about privacy.

**Hint ladder.**
1. If a user edits one line of a 2 GB file, what do you upload?
2. In what order do chunks and metadata get written, and why?
3. Two devices edit the same file offline. What happens when they reconnect?

**Deep dives by area.** Partitioning: shard metadata by user or namespace, hot shared folders. Consensus: atomic commit of a file version, optimistic concurrency with a version number. Fault tolerance: cross-region replication, repairing lost blocks.

**Follow-ups.** Selective sync; file previews; sharing links with expiry; versioning and trash.
