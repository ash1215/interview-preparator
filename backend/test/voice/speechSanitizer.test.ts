import { describe, expect, it } from 'vitest'
import { sanitizeForSpeech } from '../../src/voice/speechSanitizer'

describe('sanitizeForSpeech', () => {
  it.each([
    ['**Bold** and *italic* and __strong__', 'Bold and italic and strong'],
    ['Use `Map.get` here', 'Use Map.get here'],
    ['## Approach\nHash it', 'Approach Hash it'],
    ['- first point\n- second point', 'first point second point'],
    ['1. step one\n2) step two', 'step one step two'],
    ['See [the docs](https://example.com/x) now', 'See the docs now'],
    ['A → B', 'A , then B'],
    ['Use a tree -> then a map', 'Use a tree , then then a map'],
  ])('removes markdown: %j', (input, expected) => {
    expect(sanitizeForSpeech(input)).toBe(expected)
  })

  it('replaces a fenced code block with a short note', () => {
    const out = sanitizeForSpeech('Try this:\n```python\nprint(1)\n```\nThen measure.')
    expect(out).toContain("I've put a snippet in the chat.")
    expect(out).not.toContain('print')
    expect(out).toContain('Then measure.')
  })

  it('replaces an unclosed code fence at the end of a reply', () => {
    const out = sanitizeForSpeech('Here is code: ```ts\nconst x = 1')
    expect(out).not.toContain('const')
    expect(out).toContain("I've put a snippet in the chat.")
  })

  it.each([
    ['O(n^2) is too slow', 'big O of n squared is too slow'],
    ['O(n^2) is too slow', 'big O of n squared is too slow'],
    ['It is O(n log n) overall', 'It is big O of n log n overall'],
    ['O(n log n) sorting', 'big O of n log n sorting'],
    ['constant O(1) lookup', 'constant big O of 1 lookup'],
    ['O(log n) search', 'big O of log n search'],
    ['O(n) scan', 'big O of n scan'],
    ['O(n^3) join', 'big O of n cubed join'],
    ['O(V+E) traversal', 'big O of V+E traversal'],
  ])('spells out complexity: %j', (input, expected) => {
    expect(sanitizeForSpeech(input)).toBe(expected)
  })

  it.each([
    ['p99 latency', 'P ninety-nine latency'],
    ['p50 and p95', 'P fifty and P ninety-five'],
    ['p42 is not a known percentile', 'p42 is not a known percentile'],
  ])('spells out percentiles: %j', (input, expected) => {
    expect(sanitizeForSpeech(input)).toBe(expected)
  })

  it.each([
    ['Put it behind an API gateway', 'Put it behind an A P I gateway'],
    ['The SQL query', 'The sequel query'],
    ['Track QPS and TTL', 'Track Q P S and T T L'],
    ['Serve JSON over HTTP', 'Serve jason over H T T P'],
    ['the APIs we expose', 'the A P Is we expose'],
  ])('spells out acronyms: %j', (input, expected) => {
    expect(sanitizeForSpeech(input)).toBe(expected)
  })

  it('collapses whitespace and trims', () => {
    expect(sanitizeForSpeech('  a \n\n  b\t c  ')).toBe('a b c')
  })

  it('returns empty text for code-only replies', () => {
    expect(sanitizeForSpeech('```\nx\n```')).toBe("I've put a snippet in the chat.")
    expect(sanitizeForSpeech('   ')).toBe('')
  })
})
