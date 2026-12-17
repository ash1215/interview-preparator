// Four small function problems that between them use every spec type, each with a correct
// solution in every harness language. Used by the unit tests (canonical form) and, when a
// sandbox is available, by the conformance test that runs them for real.
import { FunctionProblemSpecSchema, type FunctionProblemSpec } from '@ip/shared'
import type { HarnessLanguage } from '../../../src/execution/harness'

export interface FunctionFixture {
  name: string
  spec: FunctionProblemSpec
  solutions: Record<HarnessLanguage, string>
}

const spec = (input: unknown): FunctionProblemSpec => FunctionProblemSpecSchema.parse(input)

export const twoSum: FunctionFixture = {
  name: 'twoSum',
  spec: spec({
    kind: 'function',
    function: 'twoSum',
    params: [
      { name: 'nums', type: 'int[]' },
      { name: 'target', type: 'int' },
    ],
    returns: 'int[]',
    samples: [
      { args: [[2, 7, 11, 15], 9], expected: [0, 1] },
      { args: [[3, 2, 4], 6], expected: [1, 2] },
    ],
    hidden: [
      { args: [[3, 3], 6], expected: [0, 1] },
      { args: [[-1, -2, -3, -4, -5], -8], expected: [2, 4] },
    ],
  }),
  solutions: {
    python: `from typing import List


def two_sum(nums: List[int], target: int) -> List[int]:
    seen = {}
    for i, n in enumerate(nums):
        if target - n in seen:
            return [seen[target - n], i]
        seen[n] = i
    return []
`,
    javascript: `function twoSum(nums, target) {
  const seen = new Map()
  for (let i = 0; i < nums.length; i++) {
    if (seen.has(target - nums[i])) return [seen.get(target - nums[i]), i]
    seen.set(nums[i], i)
  }
  return []
}
`,
    typescript: `function twoSum(nums: number[], target: number): number[] {
  const seen = new Map<number, number>()
  for (let i = 0; i < nums.length; i++) {
    const j = seen.get(target - nums[i])
    if (j !== undefined) return [j, i]
    seen.set(nums[i], i)
  }
  return []
}
`,
    java: `import java.util.*;

class Solution {
    public int[] twoSum(int[] nums, int target) {
        Map<Integer, Integer> seen = new HashMap<>();
        for (int i = 0; i < nums.length; i++) {
            Integer j = seen.get(target - nums[i]);
            if (j != null) return new int[] {j, i};
            seen.put(nums[i], i);
        }
        return new int[0];
    }
}
`,
    cpp: `#include <bits/stdc++.h>
using namespace std;

class Solution {
public:
    vector<int> twoSum(vector<int>& nums, int target) {
        unordered_map<int, int> seen;
        for (int i = 0; i < (int)nums.size(); i++) {
            auto it = seen.find(target - nums[i]);
            if (it != seen.end()) return {it->second, i};
            seen[nums[i]] = i;
        }
        return {};
    }
};
`,
    go: `package main

func twoSum(nums []int, target int) []int {
	seen := map[int]int{}
	for i, n := range nums {
		if j, ok := seen[target-n]; ok {
			return []int{j, i}
		}
		seen[n] = i
	}
	return nil
}
`,
  },
}

/** Uses every parameter type and compares rows without regard to their order. */
export const mixed: FunctionFixture = {
  name: 'mixed',
  spec: spec({
    kind: 'function',
    function: 'mixed',
    params: [
      { name: 'a', type: 'int' },
      { name: 'b', type: 'bool' },
      { name: 's', type: 'string' },
      { name: 'xs', type: 'int[]' },
      { name: 'ws', type: 'string[]' },
      { name: 'grid', type: 'int[][]' },
    ],
    returns: 'int[][]',
    compare: 'unordered',
    samples: [
      {
        args: [7, true, 'abc', [3, 1], ['x', 'yy'], [[5, 6], [1]]],
        expected: [[7], [1], [3], [3, 1], [1, 2], [5, 6], [1]],
      },
      {
        args: [-2147483648, false, '', [], [], []],
        expected: [[-2147483648], [0], [0], [], []],
      },
    ],
    hidden: [
      {
        args: [2147483647, true, 'q"\\', [0], ['', 'a'], [[], [9]]],
        expected: [[2147483647], [1], [3], [0], [0, 1], [], [9]],
      },
    ],
  }),
  solutions: {
    python: `def mixed(a, b, s, xs, ws, grid):
    out = [[a], [1 if b else 0], [len(s)], list(xs), [len(w) for w in ws]]
    out.extend(list(row) for row in grid)
    return out
`,
    javascript: `function mixed(a, b, s, xs, ws, grid) {
  return [[a], [b ? 1 : 0], [s.length], xs, ws.map((w) => w.length), ...grid]
}
`,
    typescript: `function mixed(
  a: number,
  b: boolean,
  s: string,
  xs: number[],
  ws: string[],
  grid: number[][],
): number[][] {
  return [[a], [b ? 1 : 0], [s.length], xs, ws.map((w) => w.length), ...grid]
}
`,
    java: `import java.util.*;

class Solution {
    public int[][] mixed(int a, boolean b, String s, int[] xs, String[] ws, int[][] grid) {
        List<int[]> out = new ArrayList<>();
        out.add(new int[] {a});
        out.add(new int[] {b ? 1 : 0});
        out.add(new int[] {s.length()});
        out.add(xs);
        int[] lens = new int[ws.length];
        for (int i = 0; i < ws.length; i++) lens[i] = ws[i].length();
        out.add(lens);
        out.addAll(Arrays.asList(grid));
        return out.toArray(new int[0][]);
    }
}
`,
    cpp: `#include <bits/stdc++.h>
using namespace std;

class Solution {
public:
    vector<vector<int>> mixed(int a, bool b, string s, vector<int> xs, vector<string> ws, vector<vector<int>> grid) {
        vector<vector<int>> out = {{a}, {b ? 1 : 0}, {(int)s.size()}, xs};
        vector<int> lens;
        for (auto& w : ws) lens.push_back((int)w.size());
        out.push_back(lens);
        for (auto& row : grid) out.push_back(row);
        return out;
    }
};
`,
    go: `package main

func mixed(a int, b bool, s string, xs []int, ws []string, grid [][]int) [][]int {
	bi := 0
	if b {
		bi = 1
	}
	out := [][]int{{a}, {bi}, {len(s)}, xs}
	lens := []int{}
	for _, w := range ws {
		lens = append(lens, len(w))
	}
	out = append(out, lens)
	out = append(out, grid...)
	return out
}
`,
  },
}

export const isPalindrome: FunctionFixture = {
  name: 'isPalindrome',
  spec: spec({
    kind: 'function',
    function: 'isPalindrome',
    params: [{ name: 's', type: 'string' }],
    returns: 'bool',
    samples: [
      { args: ['racecar'], expected: true },
      { args: ['hello'], expected: false },
      { args: ['ab"ba'], expected: true },
    ],
    hidden: [
      { args: [''], expected: true },
      { args: ['a\\a'], expected: true },
    ],
  }),
  solutions: {
    python: `def is_palindrome(s: str) -> bool:
    return s == s[::-1]
`,
    javascript: `function isPalindrome(s) {
  return s === s.split('').reverse().join('')
}
`,
    typescript: `function isPalindrome(s: string): boolean {
  return s === s.split('').reverse().join('')
}
`,
    java: `class Solution {
    public boolean isPalindrome(String s) {
        return new StringBuilder(s).reverse().toString().equals(s);
    }
}
`,
    cpp: `#include <bits/stdc++.h>
using namespace std;

class Solution {
public:
    bool isPalindrome(string s) {
        string r(s.rbegin(), s.rend());
        return r == s;
    }
};
`,
    go: `package main

func isPalindrome(s string) bool {
	for i, j := 0, len(s)-1; i < j; i, j = i+1, j-1 {
		if s[i] != s[j] {
			return false
		}
	}
	return true
}
`,
  },
}

export const longestCommonPrefix: FunctionFixture = {
  name: 'longestCommonPrefix',
  spec: spec({
    kind: 'function',
    function: 'longestCommonPrefix',
    params: [{ name: 'strs', type: 'string[]' }],
    returns: 'string',
    samples: [
      { args: [['flower', 'flow', 'flight']], expected: 'fl' },
      { args: [['dog', 'racecar', 'car']], expected: '' },
    ],
    hidden: [
      { args: [[]], expected: '' },
      { args: [['a']], expected: 'a' },
    ],
  }),
  solutions: {
    python: `from typing import List


def longest_common_prefix(strs: List[str]) -> str:
    if not strs:
        return ""
    prefix = strs[0]
    for s in strs[1:]:
        while not s.startswith(prefix):
            prefix = prefix[:-1]
    return prefix
`,
    javascript: `function longestCommonPrefix(strs) {
  if (strs.length === 0) return ''
  let prefix = strs[0]
  for (const s of strs.slice(1)) {
    while (!s.startsWith(prefix)) prefix = prefix.slice(0, -1)
  }
  return prefix
}
`,
    typescript: `function longestCommonPrefix(strs: string[]): string {
  if (strs.length === 0) return ''
  let prefix = strs[0]
  for (const s of strs.slice(1)) {
    while (!s.startsWith(prefix)) prefix = prefix.slice(0, -1)
  }
  return prefix
}
`,
    java: `class Solution {
    public String longestCommonPrefix(String[] strs) {
        if (strs.length == 0) return "";
        String prefix = strs[0];
        for (int i = 1; i < strs.length; i++) {
            while (!strs[i].startsWith(prefix)) prefix = prefix.substring(0, prefix.length() - 1);
        }
        return prefix;
    }
}
`,
    cpp: `#include <bits/stdc++.h>
using namespace std;

class Solution {
public:
    string longestCommonPrefix(vector<string>& strs) {
        if (strs.empty()) return "";
        string prefix = strs[0];
        for (size_t i = 1; i < strs.size(); i++) {
            while (strs[i].compare(0, prefix.size(), prefix) != 0) prefix.pop_back();
        }
        return prefix;
    }
};
`,
    go: `package main

import "strings"

func longestCommonPrefix(strs []string) string {
	if len(strs) == 0 {
		return ""
	}
	prefix := strs[0]
	for _, s := range strs[1:] {
		for !strings.HasPrefix(s, prefix) {
			prefix = prefix[:len(prefix)-1]
		}
	}
	return prefix
}
`,
  },
}

export const FIXTURES: readonly FunctionFixture[] = [
  twoSum,
  mixed,
  isPalindrome,
  longestCommonPrefix,
]
