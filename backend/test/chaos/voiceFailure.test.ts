// DESIGN §11, "Local STT / TTS engine failure": the text interview carries on, the failure is a
// recoverable error frame, and nothing is left half-saved. Providers are fakes that fail on demand.
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { encodeMicFrame, parseRoundConfig, VoiceSessionConfigSchema } from '@ip/shared'
import { FakeStt, FakeTts } from '../../src/voice/fakes'
import { VoiceError } from '../../src/voice/types'
import { startTestBackend, type TestBackend } from '../support/testBackend'
import { WsClient, closeAllClients } from '../support/wsClient'

let t: TestBackend
let interviewId: string
let stt: FakeStt
let tts: FakeTts

beforeEach(async () => {
  stt = new FakeStt('how would you shard this table?')
  tts = new FakeTts()
  t = await startTestBackend({ voice: { providers: { stt, tts, vad: null } } })
  interviewId = t.repos.interviews.create({
    roundType: 'dsa',
    status: 'active',
    config: parseRoundConfig('dsa', {}),
    aiProviderId: 'claude-cli',
    providerSessionId: '00000000-0000-4000-8000-000000000003',
    voiceConfig: VoiceSessionConfigSchema.parse({}),
    currentPhase: 'clarify',
  }).id
})

afterEach(async () => {
  closeAllClients()
  await t.close()
})

function speak(client: WsClient): void {
  client.send({ type: 'voice.ptt_start' })
  for (let i = 0; i < 4; i++) client.socket.send(encodeMicFrame(new Int16Array(1024)))
  client.send({ type: 'voice.ptt_commit' })
}

async function openVoiceSession(ttsEnabled: boolean): Promise<WsClient> {
  const client = new WsClient(t, interviewId)
  await client.expect('ai.turn_complete') // the interviewer opens the session
  client.send({
    type: 'voice.configure',
    config: VoiceSessionConfigSchema.parse({ enabled: true, mode: 'ptt', ttsEnabled }),
  })
  return client
}

describe('voice engine failures leave the text interview working', () => {
  it('still completes and stores the reply when text-to-speech fails', async () => {
    const client = await openVoiceSession(true)
    tts.fail(new VoiceError('TTS_UNAVAILABLE', 'the voice model could not load'))

    speak(client)
    const reply = await client.until('ai.turn_complete')

    // The words arrived and were stored; only the audio is missing. The failure is reported once
    // the sentence is synthesised, which happens after the text turn has completed.
    expect(reply.last.turn.contentText).toBe('Hello.')
    const failure = await client.until('error')
    expect(failure.last).toMatchObject({ code: 'TTS_UNAVAILABLE', recoverable: true })
    const roles = t.repos.turns.listByInterview(interviewId).map((r) => r.role)
    expect(roles).toEqual(['interviewer', 'candidate', 'interviewer'])
    expect(client.binaries).toEqual([])
    client.socket.close()
  })

  it('reports a speech-to-text failure, saves no turn, and accepts typed text afterwards', async () => {
    const client = await openVoiceSession(false)
    stt.fail(new VoiceError('STT_UNAVAILABLE', 'speech-to-text is not reachable'))

    speak(client)
    expect(await client.expect('error')).toMatchObject({
      code: 'STT_UNAVAILABLE',
      recoverable: true,
    })
    expect(t.repos.turns.listByInterview(interviewId).map((r) => r.role)).toEqual(['interviewer'])

    // The fallback the user is offered: type it instead.
    client.send({ type: 'chat.send', clientTurnId: 'typed-1', text: 'I would shard by user id.' })
    const reply = await client.expect('ai.turn_complete')
    expect(reply.turn.contentText).toBe('Hello.')
    expect(t.repos.turns.listByInterview(interviewId).map((r) => r.role)).toEqual([
      'interviewer',
      'candidate',
      'interviewer',
    ])
    client.socket.close()
  })
})
