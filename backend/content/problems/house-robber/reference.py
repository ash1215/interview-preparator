from typing import List


def rob(nums: List[int]) -> int:
    take, skip = 0, 0
    for value in nums:
        take, skip = skip + value, max(take, skip)
    return max(take, skip)
