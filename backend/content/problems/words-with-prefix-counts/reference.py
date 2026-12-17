from typing import List


def prefix_counts(words: List[str], queries: List[str]) -> List[int]:
    # Trie where every node counts the words that pass through it.
    root = {}
    total = len(words)
    for word in words:
        node = root
        for ch in word:
            node = node.setdefault(ch, {})
            node["#"] = node.get("#", 0) + 1
    result = []
    for q in queries:
        if q == "":
            result.append(total)
            continue
        node = root
        for ch in q:
            node = node.get(ch)
            if node is None:
                break
        result.append(0 if node is None else node.get("#", 0))
    return result
