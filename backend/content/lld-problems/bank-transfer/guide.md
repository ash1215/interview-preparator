**Core idea.** A transfer is a check (funds, validity) plus two balance updates that must happen as one step. Either one global lock (simple, correct, low throughput) or one lock per account acquired in a fixed global order (for example lowest account number first) so no two transfers can wait on each other in a cycle.

**Requirements to reveal only when asked.** Accounts are numbered from 0. Amounts are whole numbers. A refused transfer changes nothing. `total()` must always equal accounts x opening while no transfer is half done.

**Strong signals.** Spots the deadlock: lock(from) then lock(to) while another thread does the opposite. Fixes it with lock ordering, `tryLock` with back-off, or one global lock, and can say what each costs. Keeps the check and both updates inside the locked region. Separates the account (balance rules) from the bank (routing).

**Pitfalls.** `synchronized` methods on `Account` called one after the other (not atomic); locking `from` then `to` in argument order; reading a balance outside the lock then writing; using `AtomicInteger` for each balance and still doing check-then-subtract.

**Hint ladder.**
1. Which steps of a transfer must look like one step to everyone else?
2. What happens when thread A moves 0 to 1 while thread B moves 1 to 0?
3. Is there an order in which every thread could take the locks so that nobody waits in a circle?

**Twist (extensibility).** Add fees, daily limits, or a different kind of account (overdraft, savings) with its own rules; or add an audit log of every transfer. A good design puts the rules in the account type or a policy object, not in `Bank.transfer`.

**Follow-ups.** Throughput: striped locks, optimistic retry. Idempotency of retried transfers. Persisting transfers atomically.
