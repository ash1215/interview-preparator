from typing import List


def permute(nums: List[int]) -> List[List[int]]:
    result: List[List[int]] = []
    current: List[int] = []
    used = [False] * len(nums)

    def backtrack() -> None:
        if len(current) == len(nums):
            result.append(current[:])
            return
        for i, value in enumerate(nums):
            if not used[i]:
                used[i] = True
                current.append(value)
                backtrack()
                current.pop()
                used[i] = False

    backtrack()
    return result
