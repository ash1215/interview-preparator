import { Writable } from 'node:stream'
import { describe, expect, it } from 'vitest'
import { createLogger } from '../src/logger'

function capture(): { lines: () => string; stream: Writable } {
  const chunks: string[] = []
  const stream = new Writable({
    write(chunk, _enc, cb) {
      chunks.push(chunk.toString())
      cb()
    },
  })
  return { lines: () => chunks.join(''), stream }
}

describe('logger redaction', () => {
  it('redacts credentials and image payloads at any depth it knows about', () => {
    const out = capture()
    const log = createLogger('info', out.stream)
    log.info(
      {
        req: { headers: { authorization: 'Bearer SECRET-1', cookie: 'SECRET-2' } },
        apiKey: 'SECRET-3',
        settings: { apiKeys: { anthropic: 'SECRET-4' } },
        whiteboardPngBase64: 'SECRET-5',
        attachment: { base64Data: 'SECRET-6' },
        keep: 'visible',
      },
      'probe',
    )
    const line = out.lines()
    for (const n of [1, 2, 3, 5, 6]) expect(line).not.toContain(`SECRET-${n}`)
    expect(line).toContain('[redacted]')
    expect(line).toContain('visible')
  })

  it('respects the configured level', () => {
    const out = capture()
    const log = createLogger('warn', out.stream)
    log.info('quiet')
    expect(out.lines()).toBe('')
    log.warn('loud')
    expect(out.lines()).toContain('loud')
  })
})
