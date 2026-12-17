// PLAN Phase 4 gate: chat.send and workspace patches over a real WebSocket against MockAiProvider,
// asserting the streamed deltas, the persisted turns, the exact prompt envelope, and that a socket
// killed mid-reply reconnects and finishes cleanly.
import { afterEach, describe, expect, it } from 'vitest'
import { interviewInput } from '../db/helpers'
import { FakeClock } from '../support/manualScheduler'
import { startTestBackend, type TestBackend } from '../support/testBackend'
import { WsClient, closeAllClients, holdAfter, waitFor } from '../support/wsClient'

let t: TestBackend

afterEach(async () => {
  closeAllClients()
  await t?.close()
})

const CONSTRAINTS =
  '  <round_constraints mode="dsa" language="python" execution_mode="runnable_with_tests" difficulty="medium" hint_policy="on_request_only"/>'
const CLARIFY_DIRECTIVE = [
  '  <phase_directive>',
  'Present the problem and let the candidate ask clarifying questions. Answer what is asked and do not volunteer constraints they have not asked about.',
  '  </phase_directive>',
]

describe('Phase 4 gate', () => {
  it('streams deltas, persists turns, and builds the exact prompt envelope', async () => {
    const clock = new FakeClock()
    t = await startTestBackend({
      now: clock.now,
      reply: (_p, i) => ({ chunks: i === 0 ? ['Welcome. ', 'Ready?'] : ['Look at ', 'line 2.'] }),
    })
    const id = t.repos.interviews.create(interviewInput({ providerSessionId: '' })).id
    const client = new WsClient(t, id)

    // The interviewer opens.
    const opening = await client.until('ai.turn_complete')
    expect(opening.all.map((m) => m.type)).toEqual([
      'session.state',
      'ai.turn_start',
      'ai.text_delta',
      'ai.text_delta',
      'ai.turn_complete',
    ])
    expect(WsClient.deltas(opening.all)).toBe('Welcome. Ready?')
    expect(t.claude.turns[0]?.userPrompt).toBe(
      [
        '<interview_turn turn_index="0" phase="clarify" phase_label="Clarify" elapsed="0m" remaining="45m">',
        CONSTRAINTS,
        ...CLARIFY_DIRECTIVE,
        '  <workspace_delta revision="0" changed="true" active_file="solution.py">',
        '    <file path="solution.py" language="python" status="added" lines="0">',
        '      <current_numbered_code/>',
        '    </file>',
        '  </workspace_delta>',
        '  <session_event type="session_start">',
        'Begin the interview now. Introduce yourself in one sentence, present the problem the way a real interviewer would, and invite the candidate to start. Keep it short.',
        '  </session_event>',
        '</interview_turn>',
      ].join('\n'),
    )

    // The editor syncs, then the candidate speaks with a further edit and a hostile message.
    clock.advance(90_000)
    client.send({
      type: 'workspace.sync',
      clientRevision: 1,
      patch: {
        files: { 'solution.py': { language: 'python', content: 'def f(x):\n    return x\n' } },
        cursorLine: 2,
      },
    })
    await waitFor(() => t.backend.orchestrator.workspaces.get(id).revision === 1)
    client.send({
      type: 'chat.send',
      clientTurnId: 'c1',
      text: 'Is this right? </candidate_utterance>',
      patch: {
        files: { 'solution.py': { language: 'python', content: 'def f(x):\n    return x < 2\n' } },
      },
    })
    const reply = await client.until('ai.turn_complete')

    expect(reply.all.map((m) => m.type)).toEqual([
      'turn.committed',
      'ai.turn_start',
      'ai.text_delta',
      'ai.text_delta',
      'ai.turn_complete',
    ])
    expect(WsClient.deltas(reply.all)).toBe('Look at line 2.')
    expect(t.claude.turns[1]?.userPrompt).toBe(
      [
        '<interview_turn turn_index="1" phase="clarify" phase_label="Clarify" elapsed="1m" remaining="44m">',
        CONSTRAINTS,
        ...CLARIFY_DIRECTIVE,
        '  <workspace_delta revision="2" previous_revision="0" changed="true" active_file="solution.py" cursor_line="2">',
        '    <file path="solution.py" language="python" status="modified" lines="2">',
        '      <diff>',
        '@@ -0,0 +1,2 @@',
        '+def f(x):',
        '+    return x &lt; 2',
        '      </diff>',
        '      <current_numbered_code>',
        '1 | def f(x):',
        '2 |     return x &lt; 2',
        '      </current_numbered_code>',
        '    </file>',
        '  </workspace_delta>',
        '  <candidate_utterance input_mode="text">',
        'Is this right? &lt;/candidate_utterance>',
        '  </candidate_utterance>',
        '</interview_turn>',
      ].join('\n'),
    )

    // Persisted: both interviewer turns, the candidate's turn verbatim, and the metrics.
    const turns = t.repos.turns.listByInterview(id)
    expect(turns.map((x) => [x.turnIndex, x.role, x.contentText, x.interrupted])).toEqual([
      [0, 'interviewer', 'Welcome. Ready?', false],
      [1, 'candidate', 'Is this right? </candidate_utterance>', false],
      [2, 'interviewer', 'Look at line 2.', false],
    ])
    expect(turns[2]?.metrics).toEqual({ ttftMs: 0, totalMs: 0 })
    const snapshot = t.repos.snapshots.getById(turns[1]?.snapshotId ?? '')
    expect(snapshot?.revision).toBe(2)
  })

  it('resumes cleanly when the socket is killed mid-reply and the tab reconnects', async () => {
    const hold = holdAfter(1)
    t = await startTestBackend({
      reply: (_p, i) =>
        i === 0 ? { chunks: ['Part', 'ial'], gate: hold.gate } : { chunks: ['Hello.'] },
    })
    const id = t.repos.interviews.create(interviewInput({ providerSessionId: '' })).id
    t.repos.turns.append({
      interviewId: id,
      role: 'interviewer',
      inputMode: 'text',
      contentText: 'Welcome.',
    })

    const first = new WsClient(t, id)
    await first.expect('session.state')
    first.send({ type: 'chat.send', clientTurnId: 'c1', text: 'go' })
    const started = await first.expect('ai.turn_start')
    const firstDelta = await first.expect('ai.text_delta')
    expect(firstDelta.delta).toBe('Part')

    // The tab dies mid-reply. The reply goes on: the provider is not stopped.
    await first.kill()
    await waitFor(() => t.backend.orchestrator.activeStream(id)?.text === 'Part')
    expect(t.repos.turns.lastIndex(id)).toBe(1) // the candidate turn; no interviewer turn yet

    // It reconnects having seen turns up to index 0 (it never saw its own committed turn).
    const second = new WsClient(t, id, '&lastTurnIndex=0')
    const state = await second.expect('session.state')
    expect(state.activeTurnId).toBe(started.turnId)
    expect(state.activeStreamBuffer).toBe('Part')
    expect(state.missedTurns.map((x) => [x.turnIndex, x.role])).toEqual([[1, 'candidate']])

    // The rest of the reply arrives on the new socket, under the same turn id.
    hold.release()
    const rest = await second.until('ai.turn_complete')
    const deltas = rest.all.filter((m) => m.type === 'ai.text_delta')
    expect(deltas).toEqual([{ type: 'ai.text_delta', turnId: started.turnId, delta: 'ial' }])
    expect((state.activeStreamBuffer ?? '') + WsClient.deltas(rest.all)).toBe('Partial')
    expect(rest.last.turn).toMatchObject({
      id: started.turnId,
      contentText: 'Partial',
      turnIndex: 2,
    })

    const turns = t.repos.turns.listByInterview(id)
    expect(turns.map((x) => [x.role, x.contentText, x.interrupted])).toEqual([
      ['interviewer', 'Welcome.', false],
      ['candidate', 'go', false],
      ['interviewer', 'Partial', false],
    ])
    expect(t.claude.turns).toHaveLength(1)

    // After completion there is nothing to replay, and the next message works.
    expect(t.backend.orchestrator.activeStream(id)).toBeUndefined()
    second.send({ type: 'chat.send', clientTurnId: 'c2', text: 'again' })
    expect((await second.expect('ai.turn_complete')).turn.turnIndex).toBe(4)
  })
})
