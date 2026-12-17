**Core idea.** A seat map (array or map seat -> user) plus a per-user index (user -> seats) if `seatsOf` must be fast. The facade methods are the whole contract; everything else is the candidate's design.

**Requirements to reveal only when asked.** Seats are numbered 1..N. A blank user is invalid. Only the holder may cancel. `seatsOf` is ascending. Many threads call at once: exactly one of several simultaneous bookings of one seat must succeed.

**Strong signals.** Asks about concurrency early. Separates the seat store from the booking rules. Makes the check-and-set atomic (one lock around check+write, or `putIfAbsent` / compare-and-set) instead of check then write. Notes that two indexes (seat map and per-user map) must be updated together, so they need one lock or one owner.

**Pitfalls.** `if (!taken.contains(seat)) taken.add(seat)` on a shared set (check-then-act race); a thread-safe map with two separate calls (still a race); locking only `book` but not `cancel`; holding a lock while calling out.

**Hint ladder.**
1. What happens if two customers book the same seat at the same instant?
2. Which two steps of `book` must not be separated?
3. How would you guard the seat map and the per-user index so they never disagree?

**Twist (extensibility).** Add seat categories (standard, premium) with different prices and a booking fee rule, or add a hold: a seat can be held for five minutes before payment and expires. Good designs add a strategy / state to the seat without touching the callers.

**Follow-ups.** Many halls: shard by hall to cut lock contention. Waiting list when the hall is full. Making cancel and re-book atomic as a swap.
