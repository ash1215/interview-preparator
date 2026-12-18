// The turn coordinator, exercised through the real WebSocket hub with scripted mock providers.
import { afterEach, describe, expect, it } from 'vitest'
import { parseRoundConfig, type WorkspacePatch } from '@ip/shared'
import { executionRowToResult } from '../../src/context/snapshotMapper'
import { PHASE_TICK_MS } from '../../src/orchestrator/interviewCoordinator'
import type { CreateInterviewInput } from '../../src/db/repositories'
import type { MockTurnScript } from '../../src/ai/mockProvider'
import { interviewInput } from '../db/helpers'
import { FakeClock, ManualScheduler } from '../support/manualScheduler'
import { startTestBackend, type TestBackend, type TestBackendOptions } from '../support/testBackend'
import { WsClient, closeAllClients, holdAfter, waitFor } from '../support/wsClient'

let t: TestBackend
let clock: FakeClock
let scheduler: ManualScheduler

async function start(options: TestBackendOptions = {}): Promise<void> {
  clock = new FakeClock()
  scheduler = new ManualScheduler()
  t = await startTestBackend({ now: clock.now, scheduler, ...options })
}

afterEach(async () => {
  closeAllClients()
  await t?.close()
})

/** An active DSA interview whose provider session has not been created yet. */
function createInterview(overrides: Partial<CreateInterviewInput> = {}): string {
  return t.repos.interviews.create(interviewInput({ providerSessionId: '', ...overrides })).id
}

/** Gives the interview an opening turn, so connecting does not trigger one. */
function seedOpening(id: string): void {
  t.repos.turns.append({
    interviewId: id,
    role: 'interviewer',
    inputMode: 'text',
    contentText: 'Welcome.',
  })
}

/** Scripts by turn index; later turns reply "Hello." */
function scripted(...scripts: MockTurnScript[]) {
  return (_params: unknown, index: number): MockTurnScript =>
    scripts[index] ?? { chunks: ['Hello.'] }
}

let sendSeq = 0
function say(client: WsClient, text: string, patch?: WorkspacePatch): string {
  const clientTurnId = `c-${++sendSeq}`
  client.send({ type: 'chat.send', clientTurnId, text, ...(patch ? { patch } : {}) })
  return clientTurnId
}

const solution = (content: string): WorkspacePatch => ({
  files: { 'solution.py': { language: 'python', content } },
})

describe('the opening turn', () => {
  it('has the interviewer speak first when a tab connects, and creates the provider session lazily', async () => {
    await start()
    const id = createInterview()
    expect(t.claude.sessions).toHaveLength(0)

    const client = new WsClient(t, id)
    const { all, last } = await client.until('ai.turn_complete')

    expect(all.map((m) => m.type)).toEqual([
      'session.state',
      'ai.turn_start',
      'ai.text_delta',
      'ai.turn_complete',
    ])
    expect(all[1]).toMatchObject({
      type: 'ai.turn_start',
      utteranceSeq: 0,
      providerId: 'claude-cli',
    })
    expect(last.turn).toMatchObject({ role: 'interviewer', turnIndex: 0, contentText: 'Hello.' })
    expect(last.turn.metrics).toEqual({ ttftMs: 0, totalMs: 0 })

    expect(t.claude.sessions).toHaveLength(1)
    expect(t.claude.sessions[0]?.systemPrompt).toContain(
      'calibrated software engineering interviewer',
    )
    expect(t.repos.interviews.getById(id)?.providerSessionId).toBe('mock-session-1')
    expect(t.claude.turns[0]?.userPrompt).toContain('<session_event type="session_start">')
  })

  it('does not open again on a later connection, and reuses the provider session', async () => {
    await start()
    const id = createInterview()
    const first = new WsClient(t, id)
    await first.expect('ai.turn_complete')
    await first.kill()

    const second = new WsClient(t, id)
    const state = await second.expect('session.state')
    expect(state.missedTurns).toHaveLength(1)
    // The second connection's session.state is the last thing sent: no new turn follows.
    await waitFor(() => t.repos.turns.lastIndex(id) === 0)
    expect(t.claude.turns).toHaveLength(1)
    expect(t.claude.sessions).toHaveLength(1)
  })

  it('retries a failed opening on chat.retry', async () => {
    await start({ reply: scripted({ chunks: ['x'], failAfterChunks: 0 }) })
    const id = createInterview()
    const client = new WsClient(t, id)
    const error = await client.expect('error')
    expect(error).toMatchObject({ code: 'PROVIDER_FAILED', recoverable: true })
    expect(t.repos.turns.lastIndex(id)).toBe(-1)

    client.send({ type: 'chat.retry' })
    const done = await client.expect('ai.turn_complete')
    expect(done.turn.turnIndex).toBe(0)
  })
})

describe('chat.send', () => {
  it('streams the reply, then persists the candidate turn with a snapshot and the interviewer turn with metrics', async () => {
    await start({ reply: scripted({ chunks: ['Look at ', 'line 2.'] }) })
    const id = createInterview()
    seedOpening(id)
    const client = new WsClient(t, id)
    await client.expect('session.state')

    say(client, 'Here is my attempt', solution('def f(x):\n    return x\n'))
    const { all, last } = await client.until('ai.turn_complete')

    expect(all.map((m) => m.type)).toEqual([
      'turn.committed',
      'ai.turn_start',
      'ai.text_delta',
      'ai.text_delta',
      'ai.turn_complete',
    ])
    expect(WsClient.deltas(all)).toBe('Look at line 2.')
    expect(last.turn.contentText).toBe('Look at line 2.')

    const turns = t.repos.turns.listByInterview(id)
    expect(turns.map((x) => [x.turnIndex, x.role])).toEqual([
      [0, 'interviewer'],
      [1, 'candidate'],
      [2, 'interviewer'],
    ])
    expect(turns[1]?.snapshotId).toEqual(expect.any(String))
    expect(turns[1]?.assembledPromptDebug).toBe(t.claude.turns[0]?.userPrompt)
    expect(turns[2]?.metrics).toEqual({ ttftMs: 0, totalMs: 0 })
    expect(turns[2]?.interrupted).toBe(false)
  })

  it('measures time to first token and total time with the injected clock', async () => {
    await start({
      reply: scripted({
        chunks: ['a', 'b'],
        gate: async () => {
          clock.advance(40)
        },
      }),
    })
    const id = createInterview()
    seedOpening(id)
    const client = new WsClient(t, id)
    await client.expect('session.state')
    say(client, 'hi')
    const { last } = await client.until('ai.turn_complete')
    expect(last.turn.metrics).toEqual({ ttftMs: 40, totalMs: 80 })
  })

  it('sends the workspace patch with the message, in the envelope the provider receives', async () => {
    await start()
    const id = createInterview()
    seedOpening(id)
    const client = new WsClient(t, id)
    await client.expect('session.state')
    say(client, 'Why is it slow?', solution('print(1 < 2)'))
    await client.expect('ai.turn_complete')

    const prompt = t.claude.turns[0]?.userPrompt ?? ''
    expect(prompt).toContain('print(1 &lt; 2)')
    expect(prompt).toContain('Why is it slow?')
    expect(t.claude.turns[0]?.providerSessionId).toBe('mock-session-1')
  })

  it('rejects a second message while the interviewer is replying, and keeps only the first', async () => {
    const hold = holdAfter(1)
    await start({ reply: scripted({ chunks: ['One', 'Two'], gate: hold.gate }) })
    const id = createInterview()
    seedOpening(id)
    const client = new WsClient(t, id)
    await client.expect('session.state')

    say(client, 'first')
    await client.expect('ai.text_delta') // the reply is now paused after "One"
    say(client, 'second')
    const refused = await client.expect('error')
    expect(refused).toMatchObject({ code: 'TURN_IN_PROGRESS', recoverable: true })

    hold.release()
    const { last } = await client.until('ai.turn_complete')
    expect(last.turn.contentText).toBe('OneTwo')
    const texts = t.repos.turns.listByInterview(id).map((x) => x.contentText)
    expect(texts).toEqual(['Welcome.', 'first', 'OneTwo'])
    expect(t.claude.turns).toHaveLength(1)
  })

  it('takes the turn before its first await: two calls made back to back run one turn', async () => {
    await start()
    const id = createInterview()
    seedOpening(id)
    const sent: unknown[] = []
    const ctx = {
      interviewId: id,
      send: (m: unknown) => sent.push(m),
      sendError: (code: string) => sent.push({ type: 'error', code }),
    }
    const message = (clientTurnId: string) =>
      ({ type: 'chat.send', clientTurnId, text: 'hi' }) as const
    // No await between the calls: the second starts while the first is still collecting context.
    await Promise.all([
      t.backend.orchestrator.handle(ctx, message('a')),
      t.backend.orchestrator.handle(ctx, message('b')),
    ])
    expect(sent).toEqual([{ type: 'error', code: 'TURN_IN_PROGRESS' }])
    expect(t.claude.turns).toHaveLength(1)
    expect(t.repos.turns.listByInterview(id).filter((x) => x.role === 'candidate')).toHaveLength(1)
  })

  it('does not save a message twice when the same clientTurnId arrives again', async () => {
    await start()
    const id = createInterview()
    seedOpening(id)
    const client = new WsClient(t, id)
    await client.expect('session.state')

    const clientTurnId = say(client, 'once')
    const first = await client.expect('turn.committed')
    await client.expect('ai.turn_complete')
    client.send({ type: 'chat.send', clientTurnId, text: 'once' })
    const again = await client.expect('turn.committed')

    expect(again.candidateTurn.id).toBe(first.candidateTurn.id)
    expect(t.repos.turns.listByInterview(id).filter((x) => x.role === 'candidate')).toHaveLength(1)
    expect(t.claude.turns).toHaveLength(1)
  })

  it('refuses a patch that breaks a workspace rule, saves nothing, and stays usable', async () => {
    await start()
    const id = createInterview()
    seedOpening(id)
    const client = new WsClient(t, id)
    await client.expect('session.state')

    say(client, 'hello', { activeFilePath: 'missing.py' })
    expect(await client.expect('error')).toMatchObject({ code: 'VALIDATION_ERROR' })
    expect(t.repos.turns.lastIndex(id)).toBe(0)

    say(client, 'hello again')
    await client.expect('ai.turn_complete')
    expect(t.repos.turns.lastIndex(id)).toBe(2)
  })

  it.each([
    ['paused', 'INTERVIEW_NOT_ACTIVE'],
    ['completed', 'INTERVIEW_NOT_ACTIVE'],
  ] as const)('refuses a message to a %s interview', async (status, code) => {
    await start()
    const id = createInterview({ status })
    const client = new WsClient(t, id)
    await client.expect('session.state')
    say(client, 'hi')
    expect(await client.expect('error')).toMatchObject({ code })
    expect(t.claude.turns).toHaveLength(0)
    expect(t.repos.turns.lastIndex(id)).toBe(-1)
  })
})

describe('chat.stop', () => {
  it('keeps the partial reply as an interrupted turn, and the next message works', async () => {
    const hold = holdAfter(1)
    await start({ reply: scripted({ chunks: ['Part', 'ial'], gate: hold.gate }) })
    const id = createInterview()
    seedOpening(id)
    const client = new WsClient(t, id)
    await client.expect('session.state')

    say(client, 'go')
    await client.expect('ai.text_delta')
    client.send({ type: 'chat.stop' })
    const interrupted = await client.expect('ai.turn_interrupted')
    expect(interrupted.partialText).toBe('Part')

    const saved = t.repos.turns.listByInterview(id).at(-1)
    expect(saved).toMatchObject({ role: 'interviewer', contentText: 'Part', interrupted: true })
    expect(saved?.id).toBe(interrupted.turnId)

    say(client, 'again')
    const { last } = await client.until('ai.turn_complete')
    expect(last.turn.contentText).toBe('Hello.')
  })

  it('saves nothing when stopped before any text', async () => {
    const hold = holdAfter(0)
    await start({ reply: scripted({ chunks: ['never'], gate: hold.gate }) })
    const id = createInterview()
    seedOpening(id)
    const client = new WsClient(t, id)
    await client.expect('session.state')

    say(client, 'go')
    await client.expect('ai.turn_start')
    client.send({ type: 'chat.stop' })
    expect(await client.expect('ai.turn_interrupted')).toMatchObject({ partialText: '' })
    expect(t.repos.turns.listByInterview(id).map((x) => x.role)).toEqual([
      'interviewer',
      'candidate',
    ])
  })

  it('does nothing when no reply is in flight', async () => {
    await start()
    const id = createInterview()
    seedOpening(id)
    const client = new WsClient(t, id)
    await client.expect('session.state')
    client.send({ type: 'chat.stop' })
    say(client, 'hi')
    const { all } = await client.until('ai.turn_complete')
    expect(all.some((m) => m.type === 'error')).toBe(false)
  })
})

describe('provider failures and chat.retry', () => {
  it('reports the failure, saves no interviewer turn, and retries with the same prompt', async () => {
    await start({ reply: scripted({ chunks: ['half', 'way'], failAfterChunks: 1 }) })
    const id = createInterview()
    seedOpening(id)
    const client = new WsClient(t, id)
    await client.expect('session.state')

    say(client, 'my answer', solution('x = 1'))
    const { all, last } = await client.until('error')
    expect(last).toMatchObject({ code: 'PROVIDER_FAILED', recoverable: true })
    expect(WsClient.deltas(all)).toBe('half')
    expect(t.repos.turns.listByInterview(id).map((x) => x.role)).toEqual([
      'interviewer',
      'candidate',
    ])

    client.send({ type: 'chat.retry' })
    const done = await client.expect('ai.turn_complete')
    expect(done.turn.contentText).toBe('Hello.')
    expect(t.claude.turns).toHaveLength(2)
    expect(t.claude.turns[1]?.userPrompt).toBe(t.claude.turns[0]?.userPrompt)
    expect(t.repos.turns.listByInterview(id).map((x) => x.role)).toEqual([
      'interviewer',
      'candidate',
      'interviewer',
    ])
  })

  it('reports an unavailable provider as PROVIDER_UNAVAILABLE', async () => {
    await start()
    const id = createInterview({ aiProviderId: 'cursor-cli' })
    seedOpening(id)
    const client = new WsClient(t, id)
    await client.expect('session.state')
    t.cursor.createProviderSession = async () => {
      const { AiProviderError } = await import('../../src/ai/types')
      throw new AiProviderError('AI_PROVIDER_UNAVAILABLE', 'cursor-agent is not installed', false)
    }
    say(client, 'hi')
    expect(await client.expect('error')).toMatchObject({
      code: 'PROVIDER_UNAVAILABLE',
      recoverable: false,
    })
  })

  it('refuses a retry when the interviewer has already replied', async () => {
    await start()
    const id = createInterview()
    seedOpening(id)
    const client = new WsClient(t, id)
    await client.expect('session.state')
    client.send({ type: 'chat.retry' })
    expect(await client.expect('error')).toMatchObject({ code: 'CONFLICT' })
    expect(t.claude.turns).toHaveLength(0)
  })
})

describe('the round and the clock', () => {
  it('moves the interview into the phase that matches the elapsed time', async () => {
    await start()
    const id = createInterview()
    seedOpening(id)
    const client = new WsClient(t, id)
    await client.expect('session.state')

    clock.advance(20 * 60_000) // 20 of 45 minutes: the "code" phase
    say(client, 'hi')
    await client.expect('ai.turn_complete')
    expect(t.repos.interviews.getById(id)?.currentPhase).toBe('code')
    expect(t.claude.turns[0]?.userPrompt).toContain(
      'phase="code" phase_label="Code" elapsed="20m" remaining="25m"',
    )
  })

  it('asks for the mid-round twist once, in the first turn after the threshold', async () => {
    await start()
    const id = createInterview({
      roundType: 'lld',
      config: parseRoundConfig('lld', {}),
      currentPhase: 'requirements',
    })
    seedOpening(id)
    const client = new WsClient(t, id)
    await client.expect('session.state')

    say(client, 'early')
    await client.expect('ai.turn_complete')
    expect(t.claude.turns[0]?.userPrompt).not.toContain('interviewer_twist_directive')

    clock.advance(45 * 60_000) // 45 of 60 minutes
    say(client, 'late')
    await client.expect('ai.turn_complete')
    expect(t.claude.turns[1]?.userPrompt).toContain('<interviewer_twist_directive>')
    expect(t.repos.interviews.getById(id)?.twistInjected).toBe(true)

    say(client, 'later')
    await client.expect('ai.turn_complete')
    expect(t.claude.turns[2]?.userPrompt).not.toContain('interviewer_twist_directive')
  })

  it('holds the twist back while the last run is a compile error, then asks once', async () => {
    await start()
    const id = createInterview({
      roundType: 'lld',
      config: parseRoundConfig('lld', {}),
      currentPhase: 'requirements',
    })
    seedOpening(id)
    const client = new WsClient(t, id)
    await client.expect('session.state')
    // The snapshot the prompt is built from refers to the run by id, so it must be stored.
    const record = (verdict: 'Compile Error' | 'Accepted') => {
      const row = t.repos.executions.create({
        interviewId: id,
        runKind: 'sample_tests',
        runnerId: 'fake',
        language: 'java',
        verdict,
        stdout: '',
        stderr: '',
        compileOutput: null,
        testResults: null,
        durationMs: 5,
      })
      const result = executionRowToResult(row)
      if (!result) throw new Error('the stored run is invalid')
      t.backend.orchestrator.workspaces.setLatestExecution(id, result)
    }

    clock.advance(45 * 60_000)
    record('Compile Error')
    say(client, 'stuck on the build')
    await client.expect('ai.turn_complete')
    expect(t.claude.turns[0]?.userPrompt).not.toContain('interviewer_twist_directive')
    expect(t.repos.interviews.getById(id)?.twistInjected).toBe(false)

    record('Accepted')
    say(client, 'fixed it')
    await client.expect('ai.turn_complete')
    expect(t.claude.turns[1]?.userPrompt).toContain('<interviewer_twist_directive>')

    say(client, 'and now?')
    await client.expect('ai.turn_complete')
    expect(t.claude.turns[2]?.userPrompt).not.toContain('interviewer_twist_directive')
  })

  it('counts time only while a tab is connected and the interview is active', async () => {
    await start()
    const id = createInterview()
    seedOpening(id)
    const client = new WsClient(t, id)
    await client.expect('session.state')
    expect(scheduler.delays).toEqual([PHASE_TICK_MS])

    clock.advance(60_000)
    await client.kill()
    // The phase tick stops; the idle-reap timer (PLAN P11.3) is the only one left.
    await waitFor(() => !scheduler.delays.includes(PHASE_TICK_MS))
    expect(t.repos.interviews.getById(id)).toMatchObject({
      elapsedActiveMs: 60_000,
      lastResumedAt: null,
    })

    clock.advance(10 * 60_000) // away: not counted
    const back = new WsClient(t, id)
    await back.expect('session.state')
    await waitFor(() => scheduler.pending === 1)
    clock.advance(30_000)
    scheduler.fireNext()
    const tick = await back.expect('phase.tick')
    expect(tick).toMatchObject({
      phase: 'clarify',
      elapsedMs: 90_000,
      remainingMs: 45 * 60_000 - 90_000,
    })
  })

  it('stops the clock on pause and starts it again on resume', async () => {
    await start()
    const id = createInterview()
    seedOpening(id)
    const client = new WsClient(t, id)
    await client.expect('session.state')

    clock.advance(30_000)
    client.send({ type: 'session.pause_resume', action: 'pause' })
    expect(await client.expect('interview.status')).toEqual({
      type: 'interview.status',
      status: 'paused',
    })
    expect(scheduler.pending).toBe(0)
    expect(t.repos.interviews.getById(id)).toMatchObject({
      status: 'paused',
      elapsedActiveMs: 30_000,
    })

    clock.advance(5 * 60_000)
    client.send({ type: 'session.pause_resume', action: 'resume' })
    expect(await client.expect('interview.status')).toMatchObject({ status: 'active' })
    expect(scheduler.pending).toBe(1)
    clock.advance(10_000)
    scheduler.fireNext()
    expect(await client.expect('phase.tick')).toMatchObject({ elapsedMs: 40_000 })
  })

  it('announces a phase change and the time marks on the tick', async () => {
    await start()
    const id = createInterview()
    seedOpening(id)
    const client = new WsClient(t, id)
    await client.expect('session.state')

    clock.advance(5 * 60_000) // 11% of 45 minutes: now in "approach"
    scheduler.fireNext()
    expect(await client.expect('phase.tick')).toMatchObject({
      phase: 'approach',
      nudge: 'Now: Approach',
    })
    expect(t.repos.interviews.getById(id)?.currentPhase).toBe('approach')

    clock.advance(35 * 60_000) // 40 minutes in: 5 minutes remain
    scheduler.fireNext()
    expect(await client.expect('phase.tick')).toMatchObject({ nudge: '5 minutes remaining' })
  })
})

describe('workspace.sync', () => {
  it('applies a patch that later reaches the interviewer and the reconnecting tab', async () => {
    await start()
    const id = createInterview()
    seedOpening(id)
    const client = new WsClient(t, id)
    await client.expect('session.state')
    client.send({ type: 'workspace.sync', clientRevision: 1, patch: solution('a = 1') })
    await waitFor(() => t.backend.orchestrator.workspaces.get(id).revision === 1)
    await client.kill()

    const back = new WsClient(t, id)
    const state = await back.expect('session.state')
    expect(state.serverRevision).toBe(1)
    expect(state.workspace.files['solution.py']?.content).toBe('a = 1')

    say(back, 'check this')
    await back.expect('ai.turn_complete')
    expect(t.claude.turns[0]?.userPrompt).toContain('1 | a = 1')
  })

  it('refuses a patch that breaks a rule', async () => {
    await start()
    const id = createInterview()
    seedOpening(id)
    const client = new WsClient(t, id)
    await client.expect('session.state')
    client.send({ type: 'workspace.sync', clientRevision: 1, patch: { activeFilePath: 'nope.py' } })
    expect(await client.expect('error')).toMatchObject({ code: 'VALIDATION_ERROR' })
    expect(t.backend.orchestrator.workspaces.get(id).revision).toBe(0)
  })
})

describe('cleanup', () => {
  it('disposes the provider session and closes tabs when an interview is deleted', async () => {
    await start()
    const id = createInterview()
    seedOpening(id)
    const client = new WsClient(t, id)
    await client.expect('session.state')

    const res = await fetch(`${t.url}/api/v1/interviews/${id}`, { method: 'DELETE' })
    expect(res.status).toBe(204)
    expect(t.claude.disposed).toEqual([id])
    await client.closed()
    expect(t.repos.interviews.getById(id)).toBeUndefined()
    expect(scheduler.pending).toBe(0)
  })

  it('stops a reply in flight when the interview is deleted', async () => {
    const hold = holdAfter(1)
    await start({ reply: scripted({ chunks: ['One', 'Two'], gate: hold.gate }) })
    const id = createInterview()
    seedOpening(id)
    const client = new WsClient(t, id)
    await client.expect('session.state')
    say(client, 'go')
    await client.expect('ai.text_delta')

    const res = await fetch(`${t.url}/api/v1/interviews/${id}`, { method: 'DELETE' })
    expect(res.status).toBe(204)
    hold.release()
    expect(t.repos.interviews.getById(id)).toBeUndefined()
  })

  it('closes every provider process when the backend shuts down', async () => {
    await start()
    const id = createInterview()
    seedOpening(id)
    const client = new WsClient(t, id)
    await client.expect('session.state')
    await t.backend.close()
    expect(t.claude.closeAllCalls).toBe(1)
    expect(t.cursor.closeAllCalls).toBe(1)
    // `t.close()` in afterEach closes the backend a second time; that must be harmless.
  })
})
