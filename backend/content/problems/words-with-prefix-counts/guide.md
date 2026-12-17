**Core idea.** Build a trie once; store at every node how many words pass through it; each query walks its characters and reads the count. Build O(total characters), each query O(len(query)). The naive "check every word for every query" is O(W x Q x L) and fails the 6,000 x 6,000 test.

**Clarify:** case, alphabet, empty query, duplicates, can queries repeat.

**Hint ladder.**
1. What work is repeated across queries?
2. What structure shares common prefixes between words?
3. What do you store at a node so a query does not have to enumerate words?

**Pitfalls.** Counting a word only at its end node (gives "words equal to the query"); mishandling the empty query; storing whole word lists per node (memory blow-up).

**Follow-ups.** Add and remove words online. Return the lexicographically smallest word with the prefix. Sorted array plus binary search as an alternative, and when it wins.

**Signals.** Strong: compares trie with sorted-array binary search and with a hash map of all prefixes (memory cost).
