**Numbers to give when asked.** 20M documents (about 200M chunks), 50k employees, 20 queries per second at peak, answer time under 6 seconds with the first words streaming in 1.5 seconds. Documents change all day; a change should be searchable within 15 minutes. Different people have different access rights, and they change.

**Expected components.** Connectors and an ingestion queue; parsing and chunking; an embedding service (batch and incremental); a vector index plus a keyword index (hybrid search); a metadata store with access control lists; a query service that rewrites the question, retrieves, filters by permission, re-ranks, builds the prompt and calls the language model; citation mapping; a cache of embeddings and of frequent answers; an evaluation pipeline and feedback store.

**Key trade-offs.** Permission filtering at query time (always correct, filters inside the index) vs at index time (copies per group). Chunk size and overlap. Freshness vs embedding cost. Hosted vs self-hosted model: cost, latency, data-handling rules. Hallucination control: only answer from retrieved text, refuse when evidence is weak.

**Strong signals.** Raises access control and prompt injection from documents without being asked; separates the ingestion path from the query path; proposes an evaluation set and metrics for retrieval and for answers; adds caching and rate limits for the model calls.

**Pitfalls.** Retrieval with no permission check; sending whole documents to the model; no way to tell if quality got worse after a change; no deletion path when a document is removed.

**Hint ladder.**
1. How does the system make sure someone never sees text from a document they cannot open?
2. A document is edited. What has to happen before the next question about it is answered correctly?
3. How would you know that a change to the chunking made answers better or worse?

**Deep dives by area.** Caching: query and embedding caches, prompt caching. Messaging: ingestion queue, retries, ordering of updates and deletes. Observability and security: tracing each answer to its sources, prompt injection, data retention.

**Follow-ups.** Multi-turn conversations; tables and images in documents; per-team models; cost controls.
