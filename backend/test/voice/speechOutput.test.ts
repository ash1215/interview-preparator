import { describe, expect, it } from 'vitest'
import { FakeTts } from '../../src/voice/fakes'
import { createSpeechOutput } from '../../src/voice/speechOutput'
import { TtsQueue } from '../../src/voice/ttsQueue'
import { VoiceError, type TtsProvider } from '../../src/voice/types'

interface AudioRecord {
  seq: number
  hz: number
  length: number
}

/** Collects audio frames and resolves `done` after `expected` of them (the queue runs on its own schedule). */
function audioCollector(expected: number) {
  const sent: AudioRecord[] = []
  let resolveDone!: () => void
  const done = new Promise<void>((resolve) => {
    resolveDone = resolve
  })
  const onAudio = (seq: number, hz: number, length: number) => {
    sent.push({ seq, hz, length })
    if (sent.length === expected) resolveDone()
  }
  return { sent, done, onAudio }
}

describe('TtsQueue', () => {
  it('synthesizes queued sentences in order and forwards each one', async () => {
    const tts = new FakeTts()
    const got: number[] = []
    const queue = new TtsQueue({
      provider: tts,
      voiceId: 'af_heart',
      speed: 1,
      onAudio: (pcm) => got.push(pcm.length),
      onError: () => {
        throw new Error('no error expected')
      },
    })
    queue.enqueue('First.')
    queue.enqueue('Second one.')
    queue.enqueue('Third.')
    await queue.idle()
    expect(tts.sentences).toEqual(['First.', 'Second one.', 'Third.'])
    expect(got).toEqual(['First.'.length * 10, 'Second one.'.length * 10, 'Third.'.length * 10])
  })

  it('discards the sentence in flight when aborted, so stale audio never plays', async () => {
    const tts = new FakeTts()
    tts.holdUntilReleased()
    const got: number[] = []
    const queue = new TtsQueue({
      provider: tts,
      voiceId: 'af_heart',
      speed: 1,
      onAudio: (pcm) => got.push(pcm.length),
      onError: () => undefined,
    })
    queue.enqueue('This is stale.')
    queue.enqueue('So is this.')
    queue.abort()
    tts.release()
    await queue.idle()
    expect(got).toEqual([])
    expect(queue.aborted).toBe(true)
  })

  it('ignores sentences queued after an abort', async () => {
    const tts = new FakeTts()
    const got: number[] = []
    const queue = new TtsQueue({
      provider: tts,
      voiceId: 'af_heart',
      speed: 1,
      onAudio: (pcm) => got.push(pcm.length),
      onError: () => undefined,
    })
    queue.abort()
    queue.enqueue('Too late.')
    await queue.idle()
    expect(tts.sentences).toEqual([])
    expect(got).toEqual([])
  })

  it('stops at the first synthesis failure and reports it as a recoverable voice error', async () => {
    const tts = new FakeTts()
    tts.fail(new VoiceError('TTS_UNAVAILABLE', 'the voice model could not load'))
    const errors: VoiceError[] = []
    const queue = new TtsQueue({
      provider: tts,
      voiceId: 'af_heart',
      speed: 1,
      onAudio: () => {
        throw new Error('no audio expected')
      },
      onError: (err) => errors.push(err),
    })
    queue.enqueue('One.')
    queue.enqueue('Two.')
    await queue.idle()
    expect(errors).toHaveLength(1)
    expect(errors[0]?.code).toBe('TTS_UNAVAILABLE')
    expect(tts.sentences).toEqual(['One.'])
  })

  it('wraps an unexpected provider error as TTS_UNAVAILABLE', async () => {
    const broken: TtsProvider = {
      id: 'broken',
      sampleHz: 24_000,
      synthesize: async () => {
        throw new Error('onnx exploded')
      },
    }
    const errors: VoiceError[] = []
    const queue = new TtsQueue({
      provider: broken,
      voiceId: 'af_heart',
      speed: 1,
      onAudio: () => undefined,
      onError: (err) => errors.push(err),
    })
    queue.enqueue('Boom.')
    await queue.idle()
    expect(errors[0]).toBeInstanceOf(VoiceError)
    expect(errors[0]?.code).toBe('TTS_UNAVAILABLE')
  })
})

describe('createSpeechOutput', () => {
  it('turns streamed deltas into sanitized sentences and audio frames, in order', async () => {
    const tts = new FakeTts()
    const sentences: string[] = []
    const audio = audioCollector(2)
    const speech = createSpeechOutput({
      utteranceSeq: 4,
      provider: tts,
      voiceId: 'af_heart',
      speed: 1,
      now: () => 0,
      sendSentence: (seq, spokenText) => {
        expect(seq).toBe(4)
        sentences.push(spokenText)
      },
      sendAudio: (seq, hz, pcm) => audio.onAudio(seq, hz, pcm.length),
      onError: () => undefined,
    })
    speech.push('The cost is O(n^2) here. ')
    speech.push('Use `a` map')
    speech.finish()
    await audio.done
    expect(sentences).toEqual(['The cost is big O of n squared here.', 'Use a map'])
    expect(audio.sent.every((s) => s.seq === 4 && s.hz === 24_000)).toBe(true)
    expect(audio.sent.map((s) => s.length)).toEqual([
      'The cost is big O of n squared here.'.length * 10,
      'Use a map'.length * 10,
    ])
  })

  it('records the time to first audio, once a frame goes out', async () => {
    const audio = audioCollector(1)
    let clock = 100
    const speech = createSpeechOutput({
      utteranceSeq: 0,
      provider: new FakeTts(),
      voiceId: 'af_heart',
      speed: 1,
      now: () => clock,
      sendSentence: () => undefined,
      sendAudio: (seq, hz, pcm) => audio.onAudio(seq, hz, pcm.length),
      onError: () => undefined,
    })
    const reported: number[] = []
    speech.onFirstAudio((ms) => reported.push(ms))
    expect(speech.firstAudioMs).toBeUndefined()
    speech.push('Hello there.')
    speech.finish()
    clock = 350 // the first frame goes out 250 ms after the turn started (at 100)
    await audio.done
    expect(speech.firstAudioMs).toBe(250)
    expect(reported).toEqual([250])
  })

  it('stops speaking after an abort: queued audio is dropped and later text is ignored', async () => {
    const tts = new FakeTts()
    tts.holdUntilReleased()
    const sentences: string[] = []
    const speech = createSpeechOutput({
      utteranceSeq: 1,
      provider: tts,
      voiceId: 'af_heart',
      speed: 1,
      now: () => 0,
      sendSentence: (_seq, spokenText) => sentences.push(spokenText),
      sendAudio: () => {
        throw new Error('no audio after stop')
      },
      onError: () => undefined,
    })
    speech.push('First sentence. Second sentence. ')
    speech.abort()
    speech.push('After the stop. ')
    tts.release()
    await new Promise((resolve) => setImmediate(resolve))
    // Sentences completed before the stop were already announced; nothing after it is.
    expect(sentences).toEqual(['First sentence.', 'Second sentence.'])
  })
})
