import { describe, expect, it } from 'vitest'
import { SentenceChunker } from '../../src/voice/sentenceChunker'

/** Feeds `text` in pieces of `size` characters and returns every chunk, flushed at the end. */
function chunkAll(text: string, size = text.length): string[] {
  const chunker = new SentenceChunker()
  const out: string[] = []
  for (let i = 0; i < text.length; i += size) out.push(...chunker.push(text.slice(i, i + size)))
  out.push(...chunker.flush())
  return out
}

describe('SentenceChunker', () => {
  it('splits complete sentences and keeps the terminator', () => {
    expect(chunkAll('Good answer. Now the follow-up question?')).toEqual([
      'Good answer.',
      'Now the follow-up question?',
    ])
  })

  it('gives the same sentences whatever the delta size (streaming)', () => {
    const text = 'Start with the constraints. Then choose a data structure. Why that one?'
    const whole = chunkAll(text)
    for (const size of [1, 2, 3, 7, 13]) expect(chunkAll(text, size)).toEqual(whole)
  })

  it('does not end a sentence at abbreviations', () => {
    expect(chunkAll('Use a cache, e.g. an LRU map. Then stop.')).toEqual([
      'Use a cache, e.g. an LRU map.',
      'Then stop.',
    ])
    expect(chunkAll('Ask Dr. Patel about it. Okay.')).toEqual(['Ask Dr. Patel about it.', 'Okay.'])
  })

  it('does not end a sentence at a decimal point', () => {
    expect(chunkAll('Aim for 99.9% uptime. Keep it.')).toEqual([
      'Aim for 99.9% uptime.',
      'Keep it.',
    ])
  })

  it('keeps closing quotes and brackets with their sentence', () => {
    expect(chunkAll('He said "ship it." Then he left.')).toEqual([
      'He said "ship it."',
      'Then he left.',
    ])
  })

  it('splits on a paragraph break even without a terminator', () => {
    expect(chunkAll('First idea\n\nSecond idea')).toEqual(['First idea', 'Second idea'])
  })

  it('cuts the first chunk early at a clause break once it is long enough', () => {
    const chunker = new SentenceChunker()
    // The comma after "here" is too early to cut (it would leave a 16-character chunk).
    expect(chunker.push('Good start here, but the complexity is still too high, so')).toEqual([
      'Good start here, but the complexity is still too high,',
    ])
    expect(chunker.flush()).toEqual(['so'])
  })

  it('cuts only the first chunk at a clause break; later chunks wait for a sentence end', () => {
    const chunker = new SentenceChunker()
    expect(chunker.push('Start here. ')).toEqual(['Start here.'])
    expect(chunker.push('Then a long clause, with more words, and no end yet')).toEqual([])
    expect(chunker.flush()).toEqual(['Then a long clause, with more words, and no end yet'])
  })

  it('flushes what is left at the end of the reply', () => {
    expect(chunkAll('Trailing thought without a full stop')).toEqual([
      'Trailing thought without a full stop',
    ])
  })

  it('drops whitespace-only text and reset forgets the buffer', () => {
    expect(chunkAll('   ')).toEqual([])
    const chunker = new SentenceChunker()
    chunker.push('half a sentence')
    chunker.reset()
    expect(chunker.flush()).toEqual([])
  })
})
