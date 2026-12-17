from typing import List


def tree_diameter(edges: List[List[int]]) -> int:
    n = len(edges) + 1
    adj = [[] for _ in range(n)]
    for a, b in edges:
        adj[a].append(b)
        adj[b].append(a)

    def farthest(source: int):
        dist = [-1] * n
        dist[source] = 0
        stack = [source]
        far = source
        while stack:
            node = stack.pop()
            for nxt in adj[node]:
                if dist[nxt] == -1:
                    dist[nxt] = dist[node] + 1
                    if dist[nxt] > dist[far]:
                        far = nxt
                    stack.append(nxt)
        return far, dist[far]

    start, _ = farthest(0)
    _, diameter = farthest(start)
    return diameter
