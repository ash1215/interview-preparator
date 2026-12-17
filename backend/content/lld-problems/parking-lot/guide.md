**Core idea.** Separate three things: finding and holding a spot (allocation), pricing (fee rules), and tickets (the record that links the two). A `Vehicle`/`SpotType` concept decides which spots a vehicle may use; a pricing strategy computes the fee from the type and the time; the lot owns the free-spot bookkeeping. Allocation must be atomic: two cars must never get the last spot.

**Requirements to reveal only when asked.** Types are bike and car. A bike prefers a bike spot and falls back to a car spot, and then pays the car rate; a car never takes a bike spot. Fees are per started hour with the first 15 minutes free. Tickets are numbered `T1`, `T2`, ... and only successful parks use a number. A ticket can be used once. Several entrances call `park` at once.

**Strong signals.** Puts the fee rules behind a strategy so rates can change. Remembers which spot type each ticket actually took (needed for the bike-in-car-spot rate). Uses one lock (or per-type counters guarded together) around check-and-take. Discusses nearest-spot assignment as an extension, not as the first step.

**Pitfalls.** Charging a bike by vehicle type even when it sits in a car spot; computing `available("bike")` as only the bike spots; checking availability and then parking in two unguarded steps; reusing a ticket number after a failed park; rounding the fee down instead of up.

**Hint ladder.**
1. What do you need to remember per ticket so the fee is right at exit?
2. Which values change when a vehicle parks, and what must be true in between?
3. Where would a change of price or a new vehicle type go?

**Twist (extensibility).** Add electric vehicle spots with charging, or reserved spots, or a daily maximum fee. A good design adds a spot type and a pricing rule without editing `park`.

**Follow-ups.** Multi-floor lots and nearest-spot search; a payment step between `unpark` and leaving; sharding the lot per floor to reduce lock contention.
