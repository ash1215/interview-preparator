import { describe, expect, it } from 'vitest'
import {
  FRAME_MIC,
  FRAME_TTS,
  MAX_UTTERANCE_SEQ,
  MIC_FRAME_BYTES,
  TTS_HEADER_BYTES,
  decodeBinaryFrame,
  encodeMicFrame,
  encodeTtsFrame,
  parseClientMessage,
  pcmBytesToInt16,
} from '../src'

describe('binary frames', () => {
  it('round-trips a mic frame', () => {
    const pcm = new Int16Array(1024).map((_, i) => i - 512)
    const frame = encodeMicFrame(pcm)
    expect(frame[0]).toBe(FRAME_MIC)
    expect(frame.byteLength).toBe(1 + MIC_FRAME_BYTES)
    const decoded = decodeBinaryFrame(frame)
    expect(decoded?.kind).toBe('mic')
    if (decoded?.kind !== 'mic') return
    expect(Array.from(pcmBytesToInt16(decoded.pcm))).toEqual(Array.from(pcm))
  })

  it('round-trips a TTS frame, including header endianness', () => {
    const pcm = Int16Array.from([-32768, -1, 0, 1, 32767])
    const frame = encodeTtsFrame(0x01020304, 24_000, pcm)
    expect(frame[0]).toBe(FRAME_TTS)
    // uint32LE utteranceSeq: least significant byte first.
    expect(Array.from(frame.subarray(1, 5))).toEqual([0x04, 0x03, 0x02, 0x01])
    // uint16LE sampleHz 24000 = 0x5dc0.
    expect(Array.from(frame.subarray(5, 7))).toEqual([0xc0, 0x5d])
    expect(frame.byteLength).toBe(TTS_HEADER_BYTES + pcm.byteLength)

    const decoded = decodeBinaryFrame(frame)
    expect(decoded?.kind).toBe('tts')
    if (decoded?.kind !== 'tts') return
    expect(decoded.utteranceSeq).toBe(0x01020304)
    expect(decoded.sampleHz).toBe(24_000)
    expect(Array.from(pcmBytesToInt16(decoded.pcm))).toEqual(Array.from(pcm))
  })

  it('handles boundary values and a frame that is a view into a larger buffer', () => {
    const frame = encodeTtsFrame(MAX_UTTERANCE_SEQ, 65_535, new Int16Array(2))
    const padded = new Uint8Array(frame.byteLength + 10)
    padded.set(frame, 5)
    const decoded = decodeBinaryFrame(padded.subarray(5, 5 + frame.byteLength))
    expect(decoded).toMatchObject({
      kind: 'tts',
      utteranceSeq: MAX_UTTERANCE_SEQ,
      sampleHz: 65_535,
    })
  })

  it('rejects out-of-range header fields when encoding', () => {
    expect(() => encodeTtsFrame(-1, 24_000, new Int16Array(1))).toThrow(RangeError)
    expect(() => encodeTtsFrame(MAX_UTTERANCE_SEQ + 1, 24_000, new Int16Array(1))).toThrow(
      RangeError,
    )
    expect(() => encodeTtsFrame(1, 0, new Int16Array(1))).toThrow(RangeError)
    expect(() => encodeTtsFrame(1, 70_000, new Int16Array(1))).toThrow(RangeError)
    expect(() => encodeMicFrame(new Uint8Array(3))).toThrow(RangeError)
  })

  it('returns null (never throws) for malformed frames', () => {
    expect(decodeBinaryFrame(new Uint8Array(0))).toBeNull()
    expect(decodeBinaryFrame(Uint8Array.from([0x09, 1, 2]))).toBeNull()
    expect(decodeBinaryFrame(Uint8Array.from([FRAME_MIC]))).toBeNull()
    expect(decodeBinaryFrame(Uint8Array.from([FRAME_MIC, 1, 2, 3]))).toBeNull()
    expect(decodeBinaryFrame(Uint8Array.from([FRAME_TTS, 1, 0, 0]))).toBeNull()
    // sampleHz = 0
    expect(decodeBinaryFrame(Uint8Array.from([FRAME_TTS, 1, 0, 0, 0, 0, 0, 1, 2]))).toBeNull()
    // odd PCM length
    expect(decodeBinaryFrame(Uint8Array.from([FRAME_TTS, 1, 0, 0, 0, 0xc0, 0x5d, 1]))).toBeNull()
  })
})

describe('client message parsing', () => {
  it('accepts a valid chat.send with a workspace patch', () => {
    const result = parseClientMessage(
      JSON.stringify({
        type: 'chat.send',
        clientTurnId: 't1',
        text: '  Can I assume sorted input?  ',
        patch: { files: { 'solution.py': { language: 'python', content: 'print(1)' } } },
      }),
    )
    expect(result.ok).toBe(true)
    if (result.ok && result.message.type === 'chat.send') {
      expect(result.message.text).toBe('Can I assume sorted input?')
    }
  })

  it('accepts chat.stop and chat.retry, which carry no payload', () => {
    for (const type of ['chat.stop', 'chat.retry']) {
      const result = parseClientMessage(JSON.stringify({ type }))
      expect(result.ok && result.message.type).toBe(type)
    }
  })

  it('rejects a pause_resume with an unknown action', () => {
    expect(
      parseClientMessage(JSON.stringify({ type: 'session.pause_resume', action: 'freeze' })).ok,
    ).toBe(false)
  })

  it('rejects non-JSON, unknown types, empty text and traversal paths', () => {
    expect(parseClientMessage('not json').ok).toBe(false)
    expect(parseClientMessage(JSON.stringify({ type: 'nope' })).ok).toBe(false)
    expect(
      parseClientMessage(JSON.stringify({ type: 'chat.send', clientTurnId: 'a', text: '   ' })).ok,
    ).toBe(false)
    const traversal = parseClientMessage(
      JSON.stringify({
        type: 'workspace.sync',
        clientRevision: 1,
        patch: { files: { '../../etc/passwd': { language: 'text', content: 'x' } } },
      }),
    )
    expect(traversal.ok).toBe(false)
  })

  it('rejects oversized or non-base64 whiteboard images', () => {
    const bad = parseClientMessage(
      JSON.stringify({
        type: 'workspace.flush_ack',
        turnId: 't',
        clientRevision: 0,
        whiteboardPngBase64: 'data:image/png;base64,AAAA',
      }),
    )
    expect(bad.ok).toBe(false)
  })
})
