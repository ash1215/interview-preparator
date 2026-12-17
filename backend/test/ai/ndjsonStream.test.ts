import { describe, expect, it } from 'vitest'
import { NdjsonLineReader, NdjsonLineTooLongError } from '../../src/ai/ndjsonStream'
import { fixtureText } from './support/fakeChild'

function collect(options?: ConstructorParameters<typeof NdjsonLineReader>[1]) {
  const values: unknown[] = []
  const malformed: string[] = []
  const reader = new NdjsonLineReader((value) => values.push(value), {
    ...options,
    onMalformed: (preview) => malformed.push(preview),
  })
  return { reader, values, malformed }
}

describe('NdjsonLineReader', () => {
  it('parses complete lines and skips blank ones', () => {
    const { reader, values } = collect()
    reader.push('{"a":1}\n\n   \n{"b":2}\n')
    reader.end()
    expect(values).toEqual([{ a: 1 }, { b: 2 }])
  })

  it('keeps multi-byte characters whole when a chunk splits them', () => {
    const text = fixtureText('claude-text-turn.ndjson')
    const whole = collect()
    whole.reader.push(text)
    whole.reader.end()

    // One byte per chunk is the worst case for a pipe. Every boundary lands inside a character.
    const bytes = Buffer.from(text, 'utf8')
    const split = collect()
    for (const byte of bytes) split.reader.push(Buffer.from([byte]))
    split.reader.end()

    expect(split.values.length).toBeGreaterThan(0)
    expect(split.values).toEqual(whole.values)
    expect(JSON.stringify(split.values)).not.toContain('\uFFFD')
    expect(JSON.stringify(split.values)).toContain('naïve café')
  })

  it('flushes a final line that has no trailing newline', () => {
    const { reader, values } = collect()
    reader.push('{"done":true}')
    expect(values).toEqual([])
    reader.end()
    expect(values).toEqual([{ done: true }])
  })

  it('skips non-JSON lines and reports a short preview without stopping', () => {
    const { reader, values, malformed } = collect()
    reader.push('warning: something odd\n{"ok":1}\n')
    reader.end()
    expect(values).toEqual([{ ok: 1 }])
    expect(malformed).toEqual(['warning: something odd'])
  })

  it('fails once a line exceeds the cap and ignores later input', () => {
    const { reader, values } = collect({ maxLineBytes: 16 })
    reader.push('{"ok":1}\n')
    reader.push('{"this line is far too long":true}\n{"after":1}\n')
    reader.end()
    expect(values).toEqual([{ ok: 1 }])
    expect(reader.error).toBeInstanceOf(NdjsonLineTooLongError)
  })

  it('counts the cap in bytes, not characters', () => {
    // Seven characters (five 3-byte euro signs and two quotes) make 17 bytes, over a 16-byte cap.
    // A character count (7) would not trip it, so this checks that the cap really counts bytes.
    const { reader, values } = collect({ maxLineBytes: 16 })
    reader.push(`"${'€'.repeat(5)}"\n`)
    reader.end()
    expect(values).toEqual([])
    expect(reader.error).not.toBeNull()
  })
})
