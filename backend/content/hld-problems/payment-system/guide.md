**Numbers to give when asked.** 5,000 payment requests per second at peak, 99.99% availability for the API, no money may be created or lost. Merchants retry on timeouts. External card processors take 0.3 to 3 seconds and sometimes time out. Audit must be able to reconstruct every balance.

**Expected components.** API gateway with authentication and idempotency keys; a payment service that owns a state machine (created, authorized, captured, failed, refunded); an append-only double-entry ledger; integrations with processors behind a retrying, circuit-breaking adapter; a message queue for events and webhooks; a reconciliation job comparing the ledger with processor and bank reports; a vault or tokenization for card data (PCI scope kept small).

**Key trade-offs.** Synchronous result vs async with webhooks. Idempotency: a key stored with the request fingerprint and the result, in the same transaction as the state change. Exactly-once is not available across a network; the design is at-least-once plus idempotent handlers. Strong consistency in the ledger (single relational database per shard) vs eventual elsewhere.

**Strong signals.** Starts with idempotency without being asked; explains what happens when the processor times out (unknown outcome, query status, never blindly retry a charge without a key); keeps the ledger append-only; mentions reconciliation as the safety net.

**Pitfalls.** Updating a balance column in place with no ledger; retrying a charge on timeout without an idempotency key; calling the processor inside a database transaction; storing raw card numbers.

**Hint ladder.**
1. What does the merchant do when their request times out, and what should be true then?
2. What do you do when the processor does not answer?
3. How would an auditor check that your numbers are right a year later?

**Deep dives by area.** Consensus and consistency: transactions in the ledger, outbox pattern for events, saga for multi-step flows. Fault tolerance: duplicate delivery, replays, regional failover without double charge. Security: tokenization, encryption, least privilege, audit logs.

**Follow-ups.** Refunds and chargebacks; multi-currency; fraud checks in the path; splitting payouts between parties.
