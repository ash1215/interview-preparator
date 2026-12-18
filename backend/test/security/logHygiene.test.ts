// PLAN P11.6: a real interview turn, typed and spoken, with the log at `debug`. What the candidate
// wrote, said, or sent to the AI must not appear anywhere in what the server logs.
import { Writable } from 'node:stream'
import { afterEach, describe, expect, it } from 'vitest'
import { encodeMicFrame, parseRoundConfig, VoiceSessionConfigSchema } from '@ip/shared'
import { createLogger } from '../../src/logger'
import { FakeStt, FakeTts } from '../../src/voice/fakes'
import { startTestBackend, type TestBackend } from '../support/testBackend'
import { WsClient, closeAllClients } from '../support/wsClient'

const CODE_MARKER = 'CODE-MARKER-9142'
const TYPED_MARKER = 'TYPED-MARKER-9142'
const SPOKEN_MARKER = 'SPOKEN-MARKER-9142'

let t: TestBackend | undefined

afterEach(async () => {
  closeAllClients()
  await t?.close()
  t = undefined
})

describe('what the server writes to its log', () => {
  it('never contains the candidate code, typed text, spoken words, or the prompt sent to the AI', async () => {
    const chunks: string[] = []
    const sink = new Writable({
      write(chunk, _encoding, done) {
        chunks.push(chunk.toString())
        done()
      },
    })
    t = await startTestBackend({
      log: createLogger('debug', sink),
      voice: {
        providers: { stt: new FakeStt(SPOKEN_MARKER), tts: new FakeTts(), vad: null },
      },
    })
    const interviewId = t.repos.interviews.create({
      roundType: 'dsa',
      status: 'active',
      config: parseRoundConfig('dsa', {}),
      aiProviderId: 'claude-cli',
      providerSessionId: '00000000-0000-4000-8000-000000000004',
      voiceConfig: VoiceSessionConfigSchema.parse({}),
      currentPhase: 'clarify',
    }).id

    const client = new WsClient(t, interviewId)
    await client.expect('ai.turn_complete') // the interviewer opens

    client.send({
      type: 'chat.send',
      clientTurnId: 'hygiene-1',
      text: TYPED_MARKER,
      patch: {
        files: { 'solution.py': { language: 'python', content: `# ${CODE_MARKER}\nx = 1\n` } },
      },
    })
    await client.expect('ai.turn_complete')

    client.send({
      type: 'voice.configure',
      config: VoiceSessionConfigSchema.parse({ enabled: true, mode: 'ptt', ttsEnabled: false }),
    })
    client.send({ type: 'voice.ptt_start' })
    for (let i = 0; i < 4; i++) client.socket.send(encodeMicFrame(new Int16Array(1024)))
    client.send({ type: 'voice.ptt_commit' })
    await client.expect('ai.turn_complete')
    client.socket.close()

    // The turns did reach the AI, so the markers were really in play.
    const sentToAi = t.claude.turns.map((turn) => turn.userPrompt).join('\n')
    expect(sentToAi).toContain(CODE_MARKER)
    expect(sentToAi).toContain(TYPED_MARKER)
    expect(sentToAi).toContain(SPOKEN_MARKER)

    const log = chunks.join('')
    expect(log).toContain('ws connected') // the logger was live, so absence below means something
    for (const marker of [CODE_MARKER, TYPED_MARKER, SPOKEN_MARKER]) {
      expect(log, marker).not.toContain(marker)
    }
    // Neither does the log carry the prompt text the AI was given.
    expect(log).not.toContain('<workspace')
  })
})
