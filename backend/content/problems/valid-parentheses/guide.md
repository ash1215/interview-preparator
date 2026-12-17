**Core idea.** A stack of opening brackets; on a closing bracket the top must be its partner. At the end the stack must be empty. O(n) time, O(n) space.

**Clarify:** empty string (valid); other characters (not in this version); very long input.

**Hint ladder.**
1. Which bracket must be closed first, the earliest opened or the latest?
2. What structure gives you "most recent first"?
3. What must be true when the string ends?

**Pitfalls.** Forgetting the "stack not empty at the end" case (`"((("`); popping from an empty stack (`"]"`); counting brackets per type, which accepts `"([)]"`.

**Follow-ups.** Return the index of the first mismatch. Longest valid substring. Support a wildcard character. Constant space for one bracket type.

**Signals.** Strong: names the invariant (stack holds unmatched openers), handles the empty-stack-on-close case without prompting.
