A **transformation sequence** from `beginWord` to `endWord` is a sequence of words `beginWord -> s1 -> s2 -> ... -> sk` such that:

- every adjacent pair of words differs by exactly **one letter**, and
- every `si` is in `wordList` (`beginWord` does not have to be).

Return the **number of words** in the shortest transformation sequence from `beginWord` to `endWord`, or `0` if there is none.

## Examples

**Example 1**

- **Input:** `beginWord = "hit", endWord = "cog", wordList = ["hot","dot","dog","lot","log","cog"]`
- **Output:** `5`
- **Explanation:** `hit -> hot -> dot -> dog -> cog` has 5 words.

**Example 2**

- **Input:** `beginWord = "hit", endWord = "cog", wordList = ["hot","dot","dog","lot","log"]`
- **Output:** `0`
- **Explanation:** `endWord` is not in the list, so no sequence exists.

## Constraints

- `1 <= beginWord.length <= 10`, and `endWord`, and every word in `wordList`, have the same length
- `1 <= wordList.length <= 5000`
- Words use lowercase English letters, `beginWord != endWord`, and the words in `wordList` are unique.
