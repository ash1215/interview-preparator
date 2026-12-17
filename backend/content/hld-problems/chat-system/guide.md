**Numbers to give when asked.** 500M users, 100M online at once, 50B messages per day (about 600k per second on average). Groups up to 500 members (channels up to 100k for a stretch goal). Message history kept forever; delivery latency under 500 ms for online users. Messages must never be lost or reordered within a conversation.

**Expected components.** Connection gateways (WebSocket) holding a user-to-connection map; a chat service assigning a per-conversation sequence number; a durable message store partitioned by conversation (wide-column store); a presence service; a push notification service for offline users; media on object storage with signed URLs; a queue between the chat service and delivery for fan-out in large groups.

**Key trade-offs.** Per-conversation ordering (a sequence number from one owner) vs global ordering (not needed). Fan-out on write to member inboxes vs readers pulling from the conversation log. Read receipts and typing indicators are high-volume, low-value, so they go off the durable path. End-to-end encryption removes server-side search.

**Strong signals.** Sets message ids and a sequence per conversation; handles the device that was offline with a sync-from-cursor call; uses acknowledgements with retry and deduplication by id; separates presence from messages.

**Pitfalls.** One global database table; polling; no deduplication so retries show duplicates; treating group fan-out like one-to-one.

**Hint ladder.**
1. How does the server know which machine holds the recipient connection?
2. What guarantees the order of two messages sent quickly in the same chat?
3. What changes for a group of 100,000?

**Deep dives by area.** Messaging: queue per partition, retries, acknowledgements. Partitioning: conversation id as the key, hot channels. Caching: recent messages and presence in memory.

**Follow-ups.** Message search; multi-device sync; deleting messages for everyone; spam control.
