**Core idea.** The behaviour depends on state (no credit, has credit, sold out). The State pattern makes each state a small class that decides what each action does; a plain `if`/`switch` on a status flag is acceptable for this size, but the candidate should be able to explain where it stops scaling. Keep inventory and money handling separate from the state logic.

**Requirements to reveal only when asked.** Coins of 5, 10, 25, 100 only. A refused selection changes nothing. Credit carries over after a purchase until refunded. `SOLD_OUT` wins over `INSERT_MORE`: an item that is gone is reported as gone whatever the credit.

**Strong signals.** Lists the states and the events before coding. Keeps `select` free of nested `if`s through state objects or a small decision table. Separates the product catalog (code, price, stock) from the money. Thinks about change-making (return coins) as a follow-up, not part of the core.

**Pitfalls.** Decrementing stock before checking the credit; letting a rejected coin change the credit; a status enum that nothing actually uses; a single class that does inventory, money and state together.

**Hint ladder.**
1. What are the situations the machine can be in?
2. For one action, say `select`, what changes in each situation?
3. If a new situation appears (out of service, maintenance mode), what would you touch?

**Twist (extensibility).** Add payment by card or note, or an out-of-service state, or discounts on the second item. A good design adds a class or strategy instead of editing a growing `switch`.

**Follow-ups.** Returning change in coins with a limited coin stock (greedy and why it can fail); concurrent access; logging transactions.
