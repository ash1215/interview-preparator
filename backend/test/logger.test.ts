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
    for (const n of [1, 2, 3, 4, 5, 6]) expect(line).not.toContain(`SECRET-${n}`)
    expect(line).toContain('[redacted]')
    expect(line).toContain('visible')
  })

  it('keeps candidate code, prompts and speech out of the log', () => {
    const out = capture()
    const log = createLogger('debug', out.stream)
    log.debug(
      {
        patch: { files: { 'a.py': { language: 'python', content: 'CODE-1' } } },
        msg: { patch: { files: { 'b.py': { language: 'python', content: 'CODE-2' } } } },
        files: { 'c.py': { content: 'CODE-3' } },
        workspace: { files: { 'd.py': { content: 'CODE-4' } } },
        userPrompt: 'PROMPT-1',
        turn: { systemPrompt: 'PROMPT-2', prompt: 'PROMPT-3', contentText: 'SPEECH-1' },
        transcript: 'SPEECH-2',
        interviewId: 'keep-me',
      },
      'probe',
    )
    const line = out.lines()
    for (const marker of ['CODE-1', 'CODE-2', 'CODE-3', 'CODE-4']) {
      expect(line).not.toContain(marker)
    }
    for (const marker of ['PROMPT-1', 'PROMPT-2', 'PROMPT-3', 'SPEECH-1', 'SPEECH-2']) {
      expect(line).not.toContain(marker)
    }
    expect(line).toContain('keep-me')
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
