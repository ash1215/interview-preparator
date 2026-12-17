**Core idea.** For each room keep its bookings ordered by start time (a sorted list or tree), and a booking fits when it does not overlap its neighbours: find the insertion point and compare with the previous end and the next start. A first-fit scan over rooms in order gives the lowest free room. The check-and-insert for a room must be one atomic step.

**Requirements to reveal only when asked.** Periods are half-open [start, end), so back-to-back bookings are fine. Rooms are numbered from 1 and the lowest free one is used. Ids count successful bookings only. Cancelling frees the period. Many threads call `book` at once: the same period must never be given to two people.

**Strong signals.** Writes the overlap rule as one tested function (`a.start < b.end && b.start < a.end`). Uses an ordered structure per room so a booking is O(log n) instead of scanning everything. Locks per room (or one lock) around check-and-insert, and discusses the cost of trying rooms in order under contention. Separates the room (its bookings) from the scheduler (choosing a room).

**Pitfalls.** Using `<=` so adjacent bookings clash; checking all rooms for a free slot and then booking without holding the lock (two threads pick the same room); a sorted list that is only sorted at insert time by a stale index; ids assigned before the booking succeeds.

**Hint ladder.**
1. When do two periods overlap? Write it as a condition.
2. How do you find a room's neighbouring bookings quickly?
3. What must be true between "this room is free" and "I took it"?

**Twist (extensibility).** Add recurring bookings, room capacity and equipment filters, or a priority booking that can bump another one. A good design makes room selection a strategy and keeps the overlap rule in one place.

**Follow-ups.** Interval tree for large rooms; per-room locks to reduce contention; time zones.
