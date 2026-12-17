import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { KokoroWorkerTts } from '../../src/voice/kokoroWorkerTts'
import { VoiceError } from '../../src/voice/types'

// The model is not installed in CI; the worker must still start, load, and report that cleanly.
const missingModels = path.join(os.tmpdir(), `ip-no-kokoro-${process.pid}`)
const options = { voiceId: 'af_heart', speed: 1 }
// The worker entry is TypeScript; vitest does not give its workers a loader, so ask for tsx explicitly.
const execArgv = ['--import', 'tsx']

describe('KokoroWorkerTts', () => {
  let tts: KokoroWorkerTts | undefined

  afterEach(async () => {
    await tts?.dispose()
    tts = undefined
  })

  it('reports a missing model as TTS_UNAVAILABLE across the worker boundary', async () => {
    tts = new KokoroWorkerTts(missingModels, execArgv)
    const err = await tts.synthesize('Hello there.', options).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(VoiceError)
    expect((err as VoiceError).code).toBe('TTS_UNAVAILABLE')
    expect((err as VoiceError).message).toContain('missing')
  }, 30_000)

  it('returns empty audio without starting a worker when the signal is already aborted', async () => {
    tts = new KokoroWorkerTts(missingModels, execArgv)
    const ac = new AbortController()
    ac.abort()
    const pcm = await tts.synthesize('Never spoken.', { ...options, signal: ac.signal })
    expect(pcm.length).toBe(0)
  })

  it('dispose is safe before any sentence', async () => {
    tts = new KokoroWorkerTts(missingModels, execArgv)
    await expect(tts.dispose()).resolves.toBeUndefined()
  })
})
