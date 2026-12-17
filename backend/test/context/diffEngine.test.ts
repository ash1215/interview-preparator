import { describe, expect, it } from 'vitest'
import { numberLines, splitLines, unifiedDiff } from '../../src/context/diffEngine'

const lines = (n: number, prefix = 'line') =>
  Array.from({ length: n }, (_, i) => `${prefix}${i + 1}`).join('\n')

/** Applies a unified diff to `oldText`. If the diff is right, the result is `newText`. */
function applyDiff(oldText: string, diff: string): string {
  const old = splitLines(oldText)
  const out: string[] = []
  let at = 0
  const rows = diff === '' ? [] : diff.split('\n')
  for (let i = 0; i < rows.length; i++) {
    const header = /^@@ -(\d+),(\d+) \+(\d+),(\d+) @@$/.exec(rows[i] as string)
    if (!header) throw new Error(`unexpected row: ${rows[i]}`)
    const oldStart = Number(header[1])
    const oldCount = Number(header[2])
    // Lines before the hunk are copied unchanged. A zero-count hunk starts after line `oldStart`.
    const hunkStart = oldCount === 0 ? oldStart : oldStart - 1
    while (at < hunkStart) out.push(old[at++] as string)
    while (i + 1 < rows.length && !(rows[i + 1] as string).startsWith('@@')) {
      const row = rows[++i] as string
      const body = row.slice(1)
      if (row[0] === ' ') {
        expect(old[at]).toBe(body)
        out.push(body)
        at++
      } else if (row[0] === '-') {
        expect(old[at]).toBe(body)
        at++
      } else out.push(body)
    }
  }
  while (at < old.length) out.push(old[at++] as string)
  return out.join('\n')
}

describe('splitLines', () => {
  it('handles empty text, a trailing newline, and CRLF', () => {
    expect(splitLines('')).toEqual([])
    expect(splitLines('a\nb\n')).toEqual(['a', 'b'])
    expect(splitLines('a\r\nb\r\n')).toEqual(['a', 'b'])
    expect(splitLines('a\n\nb')).toEqual(['a', '', 'b'])
    // One newline is one empty line, not no lines.
    expect(splitLines('\n')).toEqual([''])
  })
})

describe('numberLines', () => {
  it('numbers from 1 and pads to the widest number', () => {
    expect(numberLines('a\nb')).toBe('1 | a\n2 | b')
    const numbered = numberLines(lines(10)).split('\n')
    expect(numbered[0]).toBe(' 1 | line1')
    expect(numbered[9]).toBe('10 | line10')
  })

  it('keeps indentation and blank lines', () => {
    expect(numberLines('def f():\n\n    return 1')).toBe('1 | def f():\n2 | \n3 |     return 1')
  })

  it('is empty for an empty file', () => {
    expect(numberLines('')).toBe('')
  })
})

describe('unifiedDiff', () => {
  it('is empty for identical text, including a changed trailing newline', () => {
    expect(unifiedDiff('a\nb', 'a\nb')).toBe('')
    expect(unifiedDiff('a\nb\n', 'a\nb')).toBe('')
  })

  it('shows one changed line with context', () => {
    const diff = unifiedDiff(lines(10), lines(10).replace('line5', 'CHANGED'))
    expect(diff).toBe(
      [
        '@@ -2,7 +2,7 @@',
        ' line2',
        ' line3',
        ' line4',
        '-line5',
        '+CHANGED',
        ' line6',
        ' line7',
        ' line8',
      ].join('\n'),
    )
  })

  it('describes an added file region and a deletion', () => {
    expect(unifiedDiff('', 'a\nb')).toBe('@@ -0,0 +1,2 @@\n+a\n+b')
    expect(unifiedDiff('a\nb', '')).toBe('@@ -1,2 +0,0 @@\n-a\n-b')
  })

  it('starts a new hunk when two changes are far apart, and merges close ones', () => {
    const far = unifiedDiff(
      lines(30),
      lines(30).replace('line3\n', 'X\n').replace('line28', 'Y'),
    ) as string
    expect(far.match(/^@@/gm)).toHaveLength(2)

    const near = unifiedDiff(
      lines(30),
      lines(30).replace('line10', 'A').replace('line14', 'B'),
    ) as string
    expect(near.match(/^@@/gm)).toHaveLength(1)
  })

  it.each([
    ['insert at the start', lines(6), `new\n${lines(6)}`],
    ['append at the end', lines(6), `${lines(6)}\nnew`],
    ['delete the middle', lines(12), lines(12).replace('line6\nline7\n', '')],
    ['replace everything', lines(5), lines(5, 'other')],
    ['swap two lines', 'a\nb\nc\nd', 'a\nc\nb\nd'],
    ['repeated lines', 'x\nx\nx\ny\nx', 'x\ny\nx\nx\nx\nx'],
  ])('produces a diff that reproduces the new text: %s', (_name, oldText, newText) => {
    const diff = unifiedDiff(oldText, newText)
    expect(diff).not.toBeNull()
    expect(applyDiff(oldText, diff as string)).toBe(splitLines(newText).join('\n'))
  })

  it('returns null when the change is larger than the edit budget', () => {
    expect(unifiedDiff(lines(200, 'a'), lines(200, 'b'), { maxEdits: 100 })).toBeNull()
    // Replacing 200 lines is 400 edits: inside the default budget of 600.
    expect(unifiedDiff(lines(200, 'a'), lines(200, 'b'))).not.toBeNull()
    // Replacing 400 lines is 800 edits: the caller should send the whole file instead.
    expect(unifiedDiff(lines(400, 'a'), lines(400, 'b'))).toBeNull()
  })

  it('stays fast on a large file with a small edit', () => {
    const big = lines(20_000)
    const started = performance.now()
    const diff = unifiedDiff(big, big.replace('line10000\n', 'edited\n')) as string
    expect(diff).toContain('+edited')
    expect(performance.now() - started).toBeLessThan(1_000)
  })
})
