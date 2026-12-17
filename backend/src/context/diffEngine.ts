// Line numbering and unified diffs for the per-turn workspace delta (PLAN P4.3, DESIGN §7.3).
// The diff is a Myers O(ND) line diff with a cap on D, so a rewritten file falls back to "send the
// whole file" instead of burning time.

/** Lines of a text. A trailing newline does not add an empty last line. CRLF is normalised. */
export function splitLines(content: string): string[] {
  if (content === '') return []
  const lines = content.replace(/\r\n?/g, '\n').split('\n')
  if (lines[lines.length - 1] === '') lines.pop()
  return lines
}

/** `  1 | text`. The number column is as wide as the largest number, so columns line up. */
export function numberLines(content: string): string {
  const lines = splitLines(content)
  const width = String(lines.length).length
  return lines.map((line, i) => `${String(i + 1).padStart(width)} | ${line}`).join('\n')
}

type Op = { kind: 'equal' | 'delete' | 'insert'; text: string }

const DEFAULT_MAX_EDITS = 600
const DEFAULT_CONTEXT = 3

/** Edit script turning `a` into `b`, or `null` when it needs more than `maxEdits` edits. */
function diffLines(a: string[], b: string[], maxEdits: number): Op[] | null {
  const n = a.length
  const m = b.length
  const max = Math.min(n + m, maxEdits)
  const offset = max + 1
  const v = new Int32Array(2 * max + 3)
  const trace: Int32Array[] = []

  for (let d = 0; d <= max; d++) {
    // Snapshot before round d: backtracking reads the frontier the round started from.
    trace.push(v.slice())
    for (let k = -d; k <= d; k += 2) {
      let x: number
      if (k === -d || (k !== d && (v[offset + k - 1] ?? 0) < (v[offset + k + 1] ?? 0))) {
        x = v[offset + k + 1] ?? 0
      } else {
        x = (v[offset + k - 1] ?? 0) + 1
      }
      let y = x - k
      while (x < n && y < m && a[x] === b[y]) {
        x++
        y++
      }
      v[offset + k] = x
      if (x >= n && y >= m) return backtrack(a, b, trace, offset, d)
    }
  }
  return null
}

function backtrack(
  a: string[],
  b: string[],
  trace: Int32Array[],
  offset: number,
  last: number,
): Op[] {
  const ops: Op[] = []
  let x = a.length
  let y = b.length
  for (let d = last; d >= 0; d--) {
    const v = trace[d] as Int32Array
    const k = x - y
    const prevK =
      k === -d || (k !== d && (v[offset + k - 1] ?? 0) < (v[offset + k + 1] ?? 0)) ? k + 1 : k - 1
    const prevX = v[offset + prevK] ?? 0
    const prevY = prevX - prevK
    while (x > prevX && y > prevY) {
      ops.push({ kind: 'equal', text: a[x - 1] as string })
      x--
      y--
    }
    if (d > 0) {
      if (x === prevX) ops.push({ kind: 'insert', text: b[y - 1] as string })
      else ops.push({ kind: 'delete', text: a[x - 1] as string })
    }
    x = prevX
    y = prevY
  }
  return ops.reverse()
}

export interface DiffOptions {
  context?: number
  maxEdits?: number
}

/**
 * Unified diff of two texts with `@@ -a,b +c,d @@` hunks and no file header.
 * Returns `''` when the texts are equal as lines, and `null` when the diff is too large.
 */
export function unifiedDiff(
  oldText: string,
  newText: string,
  options: DiffOptions = {},
): string | null {
  const context = options.context ?? DEFAULT_CONTEXT
  const ops = diffLines(
    splitLines(oldText),
    splitLines(newText),
    options.maxEdits ?? DEFAULT_MAX_EDITS,
  )
  if (!ops) return null

  const changeIdx: number[] = []
  ops.forEach((op, i) => {
    if (op.kind !== 'equal') changeIdx.push(i)
  })
  if (changeIdx.length === 0) return ''

  // Group changes whose gap is small enough that their contexts touch.
  const ranges: Array<[number, number]> = []
  for (const idx of changeIdx) {
    const last = ranges[ranges.length - 1]
    if (last && idx - last[1] - 1 <= 2 * context) last[1] = idx
    else ranges.push([idx, idx])
  }

  // Old/new line counters before each op, so a hunk header is a lookup.
  const oldBefore: number[] = []
  const newBefore: number[] = []
  let o = 0
  let nn = 0
  for (const op of ops) {
    oldBefore.push(o)
    newBefore.push(nn)
    if (op.kind !== 'insert') o++
    if (op.kind !== 'delete') nn++
  }

  const out: string[] = []
  for (const [firstChange, lastChange] of ranges) {
    const start = Math.max(0, firstChange - context)
    const end = Math.min(ops.length, lastChange + context + 1)
    const slice = ops.slice(start, end)
    const oldCount = slice.filter((op) => op.kind !== 'insert').length
    const newCount = slice.filter((op) => op.kind !== 'delete').length
    const oldStart =
      oldCount === 0 ? (oldBefore[start] as number) : (oldBefore[start] as number) + 1
    const newStart =
      newCount === 0 ? (newBefore[start] as number) : (newBefore[start] as number) + 1
    out.push(`@@ -${oldStart},${oldCount} +${newStart},${newCount} @@`)
    for (const op of slice) {
      out.push((op.kind === 'equal' ? ' ' : op.kind === 'delete' ? '-' : '+') + op.text)
    }
  }
  return out.join('\n')
}
