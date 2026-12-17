**Numbers to give when asked.** 50M documents active per month, up to 100 simultaneous editors on one document (typically 2-5), edit latency to other users under 200 ms. Document size up to a few MB of text. Version history is kept. 99.95% availability.

**Expected components.** Stateful collaboration servers holding the live document session; WebSocket gateway with sticky routing by document id; an operation log per document plus periodic snapshots; a conflict-resolution scheme (operational transform with a central server order, or a CRDT); a presence service for cursors; a document store and object storage; a queue for indexing and notifications; permissions service.

**Key trade-offs.** OT (needs a central order, smaller metadata, complex transforms) vs CRDT (no central order, larger metadata, easier offline). One server per document room (simple ordering, must handle failover) vs stateless servers with a shared log. Snapshot frequency vs replay time.

**Strong signals.** Explains convergence with a small example of two inserts at the same position; routes all editors of one document to the same session owner; replays the log from the last snapshot after a crash; keeps presence off the durable path.

**Pitfalls.** Last-writer-wins on whole documents; locking the document; sending the whole document on every keystroke; ignoring reconnection and a client that was offline.

**Hint ladder.**
1. What happens when two people type at the same position at the same time?
2. Where does the order of edits get decided?
3. What does a client do after being offline for ten minutes?

**Deep dives by area.** Consensus: a single owner per document with leases vs a consensus group; ordering guarantees. Messaging: durable operation log, fan-out to editors. Fault tolerance: session owner dies, client resubmits unacknowledged operations.

**Follow-ups.** Comments and suggestions; version history and restore; access revocation while editing; very large documents.
