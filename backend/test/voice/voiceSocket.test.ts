// End to end over real sockets (PLAN P10.5, P10.9, P10.17): a push-to-talk answer becomes a voice
// candidate turn, and the AI reply comes back as text and as TTS audio frames. Providers are fakes,
// so nothing here needs a model or a server.
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  decodeBinaryFrame,
  encodeMicFrame,
  parseRoundConfig,
  VoiceSessionConfigSchema,
} from '@ip/shared'
import { FakeStt, FakeTts } from '../../src/voice/fakes'
import { startTestBackend, type TestBackend } from '../support/testBackend'
import { WsClient, closeAllClients, waitFor } from '../support/wsClient'

let t: TestBackend
let interviewId: string
let tts: FakeTts

beforeEach(async () => {
  tts = new FakeTts()
  t = await startTestBackend({
    voice: {
      providers: { stt: new FakeStt('how would you shard this table?'), tts, vad: null },
    },
  })
  interviewId = t.repos.interviews.create({
    roundType: 'dsa',
    status: 'active',
    config: parseRoundConfig('dsa', {}),
    aiProviderId: 'claude-cli',
    providerSessionId: '00000000-0000-4000-8000-000000000002',
    voiceConfig: VoiceSessionConfigSchema.parse({}),
    currentPhase: 'clarify',
  }).id
})

afterEach(async () => {
  closeAllClients()
  await t.close()
})

/** Sends `count` microphone frames of silence-or-speech (the fake STT does not look at them). */
function sendMic(client: WsClient, count: number): void {
  for (let i = 0; i < count; i++) client.socket.send(encodeMicFrame(new Int16Array(1024)))
}

describe('voice over the socket', () => {
  it('turns a push-to-talk answer into a voice candidate turn and speaks the reply', async () => {
    const client = new WsClient(t, interviewId)
    await client.expect('ai.turn_complete') // the interviewer opens the session

    client.send({
      type: 'voice.configure',
      config: VoiceSessionConfigSchema.parse({ enabled: true, mode: 'ptt', ttsEnabled: true }),
    })
    client.send({ type: 'voice.ptt_start' })
    sendMic(client, 4)
    client.send({ type: 'voice.ptt_commit' })

    // The heard words go out just before the candidate turn is committed.
    const heard = await client.until('turn.committed')
    expect(heard.all).toContainEqual({
      type: 'voice.transcript',
      interim: false,
      text: 'how would you shard this table?',
    })
    expect(heard.last.candidateTurn).toMatchObject({
      role: 'candidate',
      inputMode: 'voice',
      contentText: 'how would you shard this table?',
    })

    const reply = await client.until('ai.turn_complete')
    const sentence = reply.all.find((m) => m.type === 'ai.tts_sentence')
    expect(sentence).toMatchObject({
      type: 'ai.tts_sentence',
      utteranceSeq: 1,
      spokenText: 'Hello.',
    })

    // The audio arrives as 0x02 frames, tagged with the utterance and the sample rate.
    await waitFor(() => client.binaries.length > 0)
    const frame = decodeBinaryFrame(client.binaries[0] ?? new Uint8Array())
    expect(frame).toMatchObject({ kind: 'tts', utteranceSeq: 1, sampleHz: tts.sampleHz })
    expect(frame?.kind === 'tts' ? frame.pcm.byteLength : 0).toBe('Hello.'.length * 10 * 2)

    const stored = t.repos.turns.listByInterview(interviewId).find((r) => r.role === 'candidate')
    expect(stored?.inputMode).toBe('voice')
    expect(stored?.metrics).toMatchObject({ sttMs: expect.any(Number) })
    expect(tts.sentences).toEqual(['Hello.'])
    client.socket.close()
  })

  it('answers with text only when text-to-speech is switched off', async () => {
    const client = new WsClient(t, interviewId)
    await client.expect('ai.turn_complete')
    client.send({
      type: 'voice.configure',
      config: VoiceSessionConfigSchema.parse({ enabled: true, mode: 'ptt', ttsEnabled: false }),
    })
    client.send({ type: 'voice.ptt_start' })
    sendMic(client, 4)
    client.send({ type: 'voice.ptt_commit' })

    const reply = await client.until('ai.turn_complete')
    expect(reply.all.some((m) => m.type === 'ai.tts_sentence')).toBe(false)
    expect(tts.sentences).toEqual([])
    expect(client.binaries).toEqual([])
    client.socket.close()
  })

  it('stores the configuration with the interview, so a reconnect keeps it', async () => {
    const client = new WsClient(t, interviewId)
    await client.expect('ai.turn_complete')
    client.send({
      type: 'voice.configure',
      config: VoiceSessionConfigSchema.parse({ enabled: true, mode: 'vad', vadSilenceMs: 2200 }),
    })
    await waitFor(() => t.repos.interviews.getById(interviewId)?.voiceConfig.vadSilenceMs === 2200)
    expect(t.repos.interviews.getById(interviewId)?.voiceConfig).toMatchObject({
      enabled: true,
      mode: 'vad',
      vadSilenceMs: 2200,
    })
    client.socket.close()
  })
})
