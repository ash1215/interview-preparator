import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  MAX_WHITEBOARD_PIXELS,
  decodeWhiteboardPng,
  readWhiteboardImage,
  saveWhiteboardPng,
  whiteboardAttachment,
  whiteboardImageName,
} from '../../src/context/whiteboardImages'
import { createInterviewFs, type InterviewFs } from '../../src/storage/interviewFs'

function png(width: number, height: number, length = 64): Buffer {
  const bytes = Buffer.alloc(length, 3)
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(bytes, 0)
  bytes.writeUInt32BE(13, 8)
  bytes.write('IHDR', 12, 'latin1')
  bytes.writeUInt32BE(width, 16)
  bytes.writeUInt32BE(height, 20)
  return bytes
}

describe('decodeWhiteboardPng', () => {
  it('accepts a PNG and reports its size', () => {
    const decoded = decodeWhiteboardPng(png(1280, 720).toString('base64'))
    expect(decoded).toMatchObject({ width: 1280, height: 720 })
    expect(decoded?.bytes.equals(png(1280, 720))).toBe(true)
  })

  it.each([
    ['empty text', ''],
    ['text that is not base64', 'not base64!!'],
    [
      'a JPEG',
      Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(60)]).toString('base64'),
    ],
    ['a PNG cut off after the signature', png(10, 10).subarray(0, 12).toString('base64')],
    [
      'a file with the wrong chunk name',
      Buffer.from(png(10, 10).toString('latin1').replace('IHDR', 'IDAT'), 'latin1').toString(
        'base64',
      ),
    ],
    ['a zero-sized image', png(0, 10).toString('base64')],
    ['an enormous image', png(MAX_WHITEBOARD_PIXELS + 1, 10).toString('base64')],
  ])('rejects %s', (_name, base64) => {
    expect(decodeWhiteboardPng(base64)).toBeNull()
  })
})

describe('stored pictures', () => {
  let dir: string
  let fs: InterviewFs
  const id = '3f2a1c4e-0b1d-4e6f-9a7b-1c2d3e4f5a6b'

  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), 'ip-wb-'))
    fs = createInterviewFs(dir)
  })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  it('names a picture after the scene version it shows', () => {
    expect(whiteboardImageName(12)).toBe('whiteboard-v12.png')
    expect(whiteboardImageName(-3)).toBe('whiteboard-v0.png')
    expect(whiteboardImageName(2.9)).toBe('whiteboard-v2.png')
  })

  it('saves, reads back and turns a picture into an attachment', async () => {
    const decoded = decodeWhiteboardPng(png(100, 50).toString('base64'))!
    const relpath = await saveWhiteboardPng(fs, id, 7, decoded)
    expect(relpath).toBe('.context/whiteboard-v7.png')
    expect((await readWhiteboardImage(fs, id, relpath))?.equals(decoded.bytes)).toBe(true)

    const attachment = await whiteboardAttachment(fs, id, relpath)
    expect(attachment).toMatchObject({
      kind: 'image',
      mimeType: 'image/png',
      fileName: 'whiteboard-latest.png',
    })
    expect(Buffer.from(attachment?.base64Data ?? '', 'base64').equals(decoded.bytes)).toBe(true)
  })

  it('returns null for a missing file', async () => {
    fs.ensure(id)
    expect(await readWhiteboardImage(fs, id, '.context/whiteboard-v1.png')).toBeNull()
    expect(await whiteboardAttachment(fs, id, '.context/whiteboard-v1.png')).toBeNull()
  })

  it.each([
    '../../etc/passwd',
    '.context/../secret.png',
    '.context/whiteboard-v1.png/../x',
    '/etc/passwd',
    'whiteboard-v1.png',
  ])('refuses a stored path that is not one of ours: %s', async (relpath) => {
    const { contextDir } = fs.ensure(id)
    writeFileSync(path.join(contextDir, 'secret.png'), 'x')
    expect(await readWhiteboardImage(fs, id, relpath)).toBeNull()
  })
})
