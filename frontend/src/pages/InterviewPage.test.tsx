// The interview screen against a fake socket and a fake REST client: streaming, sending,
// reconnecting, refreshing mid-reply, and errors with retry (PLAN P5.8).
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { InterviewDto, TurnDto, WsServerMessage } from '@ip/shared'
import type { SessionDeps } from '../hooks/useInterviewSession'
import { ApiError, type Api } from '../services/api'
import {
  FakeSocketFactory,
  ManualRecovery,
  ManualTimers,
  makeInterview,
  makeSessionState,
  makeTurn,
  makeWorkspace,
  type FakeSocket,
} from '../test/fakes'
import { createFakeBoards, type FakeBoards } from '../test/fakeBoard'
import { createFakeEditors, type FakeEditors } from '../test/fakeEditor'
import { InterviewPage } from './InterviewPage'
import { axeViolations } from '../test/axe'

let factory: FakeSocketFactory
let timers: ManualTimers
let recovery: ManualRecovery
let ids: number
let editors: FakeEditors
let boards: FakeBoards

interface Setup {
  interview?: InterviewDto
  turns?: TurnDto[]
  getInterview?: Api['getInterview']
  getProblem?: Api['getProblem']
  endInterview?: Api['endInterview']
}

function deps(setup: Setup = {}): SessionDeps {
  return {
    api: {
      getInterview:
        setup.getInterview ??
        (async () => ({ interview: setup.interview ?? makeInterview(), turns: setup.turns ?? [] })),
      getProblem: setup.getProblem ?? (async () => null),
      execute: async () => {
        throw new Error('the interview page tests do not run code')
      },
      endInterview:
        setup.endInterview ??
        (async () => {
          throw new Error('this test does not end the interview')
        }),
    },
    socket: { createSocket: factory.create, timers, recovery, random: () => 1 },
    newId: () => `client-${++ids}`,
  }
}

/** Renders the page and waits for it to open its socket. */
async function openPage(setup: Setup = {}) {
  const view = render(
    <InterviewPage
      interviewId="int-1"
      deps={deps(setup)}
      ide={{ createEditor: editors.factory, timers }}
      board={{ createBoard: boards.factory, timers }}
    />,
  )
  await waitFor(() => expect(factory.sockets.length).toBeGreaterThan(0))
  return { view, socket: factory.last }
}

/** The server accepts the connection and sends its state. */
function connect(
  socket: FakeSocket,
  state: Partial<Extract<WsServerMessage, { type: 'session.state' }>> = {},
) {
  act(() => {
    socket.open()
    socket.receive(makeSessionState(state))
  })
}

function serverSends(socket: FakeSocket, ...messages: WsServerMessage[]) {
  act(() => {
    for (const message of messages) socket.receive(message)
  })
}

const input = () => screen.getByLabelText('Your message') as HTMLTextAreaElement
const type = (text: string) => fireEvent.change(input(), { target: { value: text } })
const turnTexts = () => screen.queryAllByTestId('turn').map((el) => el.textContent ?? '')

beforeEach(() => {
  factory = new FakeSocketFactory()
  timers = new ManualTimers()
  recovery = new ManualRecovery()
  ids = 0
  editors = createFakeEditors()
  boards = createFakeBoards()
})

describe('loading and connecting', () => {
  it('shows a not-found page when the interview does not exist', async () => {
    render(
      <InterviewPage
        interviewId="gone"
        deps={deps({
          getInterview: async () => {
            throw new ApiError('NOT_FOUND', 'Interview not found', 404)
          },
        })}
      />,
    )
    expect(await screen.findByText(/does not exist/i)).toBeTruthy()
    expect(factory.sockets).toHaveLength(0)
  })

  it('shows the reason when the backend cannot be reached', async () => {
    render(
      <InterviewPage
        interviewId="x"
        deps={deps({
          getInterview: async () => {
            throw new ApiError('NETWORK', 'Could not reach the backend. Is it running?', 0)
          },
        })}
      />,
    )
    expect(await screen.findByText(/Could not reach the backend/)).toBeTruthy()
  })

  it('asks the server only for the turns it has not seen', async () => {
    const { socket } = await openPage({ turns: [makeTurn(0), makeTurn(1)] })
    const url = new URL(socket.url)
    expect(url.pathname).toBe('/ws')
    expect(url.searchParams.get('interviewId')).toBe('int-1')
    expect(url.searchParams.get('lastTurnIndex')).toBe('1')
  })

  it('shows the saved conversation straight away, before the socket connects', async () => {
    await openPage({ turns: [makeTurn(0), makeTurn(1)] })
    expect(turnTexts().join('|')).toContain('message 0')
    expect(turnTexts().join('|')).toContain('message 1')
  })

  it('shows what the server has: the phase and the code in the editor', async () => {
    const { socket } = await openPage()
    connect(socket)
    expect(screen.getByLabelText('Current phase').textContent).toContain('Clarify')
    await waitFor(() => expect(editors.editors).toHaveLength(1))
    expect(editors.last.shown).toBe('solution.py')
    expect(editors.last.shownContent).toBe('# start\n')
  })

  it('opens the design workspace, with its files and diagram tab, for a design round', async () => {
    const interview = makeInterview({
      roundType: 'lld',
      config: {
        codeExpectation: 'skeleton_and_core',
        concurrencyMode: 'conceptual_discussion',
        umlExpectation: 'optional',
        extensibilityTwist: true,
        focusAreas: ['solid'],
        language: 'java',
        durationMinutes: 60,
      },
    })
    const { socket } = await openPage({ interview })
    connect(socket, {
      interview,
      workspace: makeWorkspace({
        files: { 'Garage.java': { language: 'java', content: 'public class Garage {}' } },
        activeFilePath: 'Garage.java',
      }),
    })
    await waitFor(() => expect(editors.editors).toHaveLength(1))
    expect(editors.last.shown).toBe('Garage.java')
    expect(await screen.findByRole('tab', { name: 'UML diagram' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'New file' })).toBeTruthy()
  })

  it('tells the user when the server refuses the interview', async () => {
    const { socket } = await openPage()
    act(() => socket.drop(1008))
    expect((await screen.findByRole('alert')).textContent).toMatch(/closed the connection/i)
  })
})

describe('streaming a reply', () => {
  it('shows a typing marker, then the text as it arrives, then the saved turn', async () => {
    const { socket } = await openPage()
    connect(socket)

    serverSends(socket, {
      type: 'ai.turn_start',
      turnId: 'ai-1',
      utteranceSeq: 0,
      providerId: 'claude-cli',
    })
    expect(screen.getByLabelText('The interviewer is typing')).toBeTruthy()

    serverSends(socket, { type: 'ai.text_delta', turnId: 'ai-1', delta: 'Hel' })
    expect(screen.getByTestId('draft').textContent).toContain('Hel')
    serverSends(socket, { type: 'ai.text_delta', turnId: 'ai-1', delta: 'lo there' })
    expect(screen.getByTestId('draft').textContent).toContain('Hello there')
    expect(turnTexts()).toHaveLength(0)

    serverSends(socket, {
      type: 'ai.turn_complete',
      turn: makeTurn(0, { id: 'ai-1', contentText: 'Hello there' }),
    })
    expect(screen.queryByTestId('draft')).toBeNull()
    expect(turnTexts()).toHaveLength(1)
    expect(turnTexts()[0]).toContain('Hello there')
  })

  it('shows a stopped reply as a turn marked "stopped"', async () => {
    const { socket } = await openPage({ turns: [makeTurn(0), makeTurn(1)] })
    connect(socket, { missedTurns: [] })
    serverSends(
      socket,
      { type: 'ai.turn_start', turnId: 'ai-2', utteranceSeq: 1, providerId: 'claude-cli' },
      { type: 'ai.text_delta', turnId: 'ai-2', delta: 'Half an ans' },
      { type: 'ai.turn_interrupted', turnId: 'ai-2', partialText: 'Half an ans' },
    )
    expect(screen.queryByTestId('draft')).toBeNull()
    const last = turnTexts().at(-1) ?? ''
    expect(last).toContain('Half an ans')
    expect(last).toContain('stopped')
  })
})

describe('sending a message', () => {
  it('sends chat.send, shows the message as pending, and settles when the server commits it', async () => {
    const { socket } = await openPage({ turns: [makeTurn(0)] })
    connect(socket)

    type('  My approach is a hash map  ')
    fireEvent.click(screen.getByRole('button', { name: 'Send' }))

    expect(socket.messages).toEqual([
      { type: 'chat.send', clientTurnId: 'client-1', text: 'My approach is a hash map' },
    ])
    expect(input().value).toBe('')
    expect(screen.getByTestId('pending').textContent).toContain('My approach is a hash map')

    serverSends(socket, {
      type: 'turn.committed',
      candidateTurn: makeTurn(1, { contentText: 'My approach is a hash map' }),
    })
    expect(screen.queryByTestId('pending')).toBeNull()
    expect(turnTexts().at(-1)).toContain('My approach is a hash map')
  })

  it('sends on Enter but not on Shift+Enter', async () => {
    const { socket } = await openPage()
    connect(socket)
    type('hello')
    fireEvent.keyDown(input(), { key: 'Enter', shiftKey: true })
    expect(socket.messages).toHaveLength(0)
    fireEvent.keyDown(input(), { key: 'Enter' })
    expect(socket.messages).toHaveLength(1)
  })

  it('does not send an empty message', async () => {
    const { socket } = await openPage()
    connect(socket)
    type('   ')
    expect((screen.getByRole('button', { name: 'Send' }) as HTMLButtonElement).disabled).toBe(true)
    fireEvent.keyDown(input(), { key: 'Enter' })
    expect(socket.messages).toHaveLength(0)
  })

  it('swaps Send for Stop while the interviewer replies, and Stop sends chat.stop', async () => {
    const { socket } = await openPage()
    connect(socket)
    serverSends(socket, {
      type: 'ai.turn_start',
      turnId: 'ai-1',
      utteranceSeq: 0,
      providerId: 'claude-cli',
    })
    expect(screen.queryByRole('button', { name: 'Send' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Stop' }))
    expect(socket.messages).toEqual([{ type: 'chat.stop' }])
  })

  it('puts the text back when the server refuses the message', async () => {
    const { socket } = await openPage()
    connect(socket)
    type('a long answer I do not want to lose')
    fireEvent.click(screen.getByRole('button', { name: 'Send' }))
    expect(input().value).toBe('')

    serverSends(socket, {
      type: 'error',
      code: 'TURN_IN_PROGRESS',
      message: 'The interviewer is still replying',
      recoverable: true,
    })
    await waitFor(() => expect(input().value).toBe('a long answer I do not want to lose'))
    expect(screen.queryByTestId('pending')).toBeNull()
    expect(screen.getByRole('alert').textContent).toContain('still replying')
  })

  it('disables the input while disconnected', async () => {
    const { socket } = await openPage()
    connect(socket)
    expect(input().disabled).toBe(false)
    act(() => socket.drop())
    expect(input().disabled).toBe(true)
  })
})

describe('reconnecting', () => {
  it('shows a banner while the connection is down and removes it when back', async () => {
    const { socket } = await openPage({ turns: [makeTurn(0)] })
    connect(socket)
    expect(screen.queryByText(/Reconnecting/)).toBeNull()

    act(() => socket.drop())
    expect(screen.getByText(/Connection lost. Reconnecting/)).toBeTruthy()

    act(() => {
      timers.fireNext()
    })
    const second = factory.last
    expect(second).not.toBe(socket)
    connect(second)
    expect(screen.queryByText(/Reconnecting/)).toBeNull()
  })

  it('asks only for turns after the ones it already has', async () => {
    const { socket } = await openPage({ turns: [makeTurn(0)] })
    connect(socket)
    serverSends(socket, { type: 'turn.committed', candidateTurn: makeTurn(1) })
    act(() => socket.drop())
    act(() => {
      timers.fireNext()
    })
    expect(new URL(factory.last.url).searchParams.get('lastTurnIndex')).toBe('1')
  })

  it('reconnects at once when the tab becomes visible again', async () => {
    const { socket } = await openPage()
    connect(socket)
    act(() => socket.drop())
    act(() => recovery.fire())
    expect(factory.sockets).toHaveLength(2)
  })

  it('sends again a message the server never confirmed, with the same id', async () => {
    const { socket } = await openPage({ turns: [makeTurn(0)] })
    connect(socket)
    type('did you get this?')
    fireEvent.click(screen.getByRole('button', { name: 'Send' }))
    act(() => socket.drop())
    act(() => {
      timers.fireNext()
    })
    const second = factory.last
    connect(second)
    expect(second.messages).toEqual([
      { type: 'chat.send', clientTurnId: 'client-1', text: 'did you get this?' },
    ])
  })

  it('does not send it again when the server had already saved it', async () => {
    const { socket } = await openPage({ turns: [makeTurn(0)] })
    connect(socket)
    type('already saved')
    fireEvent.click(screen.getByRole('button', { name: 'Send' }))
    act(() => socket.drop())
    act(() => {
      timers.fireNext()
    })
    const second = factory.last
    connect(second, { missedTurns: [makeTurn(1, { contentText: 'already saved' })] })
    expect(second.messages).toEqual([])
    expect(screen.queryByTestId('pending')).toBeNull()
    expect(turnTexts().at(-1)).toContain('already saved')
  })
})

describe('refreshing the tab mid-reply', () => {
  it('shows the reply so far from the server, then the rest, in one bubble', async () => {
    // First page load: the reply starts streaming, then the user refreshes.
    const first = await openPage({ turns: [makeTurn(0), makeTurn(1)] })
    connect(first.socket)
    serverSends(
      first.socket,
      { type: 'ai.turn_start', turnId: 'ai-2', utteranceSeq: 1, providerId: 'claude-cli' },
      { type: 'ai.text_delta', turnId: 'ai-2', delta: 'Part' },
    )
    first.view.unmount()
    expect(first.socket.closedByClient).toBe(true)

    // After the refresh: REST has the saved turns only. The socket state carries the live reply.
    factory = new FakeSocketFactory()
    const second = await openPage({ turns: [makeTurn(0), makeTurn(1)] })
    expect(screen.queryByTestId('draft')).toBeNull()
    connect(second.socket, { activeTurnId: 'ai-2', activeStreamBuffer: 'Part' })
    expect(screen.getByTestId('draft').textContent).toContain('Part')

    serverSends(second.socket, { type: 'ai.text_delta', turnId: 'ai-2', delta: 'ial' })
    expect(screen.getByTestId('draft').textContent).toContain('Partial')
    serverSends(second.socket, {
      type: 'ai.turn_complete',
      turn: makeTurn(2, { id: 'ai-2', contentText: 'Partial' }),
    })
    expect(screen.queryByTestId('draft')).toBeNull()
    expect(turnTexts().filter((t) => t.includes('Partial'))).toHaveLength(1)
    expect(turnTexts()).toHaveLength(3)
  })

  it('does not leak state from the previous interview page', async () => {
    const first = await openPage({ turns: [makeTurn(0)] })
    connect(first.socket)
    first.view.unmount()
    factory = new FakeSocketFactory()
    await openPage({ turns: [] })
    expect(turnTexts()).toHaveLength(0)
  })
})

describe('errors and retry', () => {
  const providerError: WsServerMessage = {
    type: 'error',
    code: 'PROVIDER_FAILED',
    message: 'The interviewer failed to reply',
    recoverable: true,
  }

  it('offers Retry after a provider failure, and sends chat.retry', async () => {
    const { socket } = await openPage({ turns: [makeTurn(0), makeTurn(1)] }) // candidate spoke last
    connect(socket)
    serverSends(socket, providerError)

    const alert = screen.getByRole('alert')
    expect(alert.textContent).toContain('The interviewer failed to reply')
    fireEvent.click(within(alert).getByRole('button', { name: 'Retry' }))
    expect(socket.messages).toEqual([{ type: 'chat.retry' }])
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('offers Retry when the opening failed and there are no turns yet', async () => {
    const { socket } = await openPage()
    connect(socket)
    serverSends(socket, providerError)
    expect(screen.getByRole('button', { name: 'Retry' })).toBeTruthy()
  })

  it('does not offer Retry when the interviewer spoke last (the server would refuse it)', async () => {
    const { socket } = await openPage({ turns: [makeTurn(0)] })
    connect(socket)
    serverSends(socket, providerError)
    expect(screen.getByRole('alert')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull()
  })

  it('does not offer Retry for an error that retrying cannot fix', async () => {
    const { socket } = await openPage({ turns: [makeTurn(0), makeTurn(1)] })
    connect(socket)
    serverSends(socket, {
      type: 'error',
      code: 'VALIDATION_ERROR',
      message: 'Bad input',
      recoverable: true,
    })
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull()
  })

  it('lets the user dismiss an error, and a new reply clears it', async () => {
    const { socket } = await openPage({ turns: [makeTurn(0), makeTurn(1)] })
    connect(socket)
    serverSends(socket, providerError)
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }))
    expect(screen.queryByRole('alert')).toBeNull()

    serverSends(socket, providerError)
    serverSends(socket, {
      type: 'ai.turn_start',
      turnId: 'ai-9',
      utteranceSeq: 1,
      providerId: 'claude-cli',
    })
    expect(screen.queryByRole('alert')).toBeNull()
  })
})

describe('the clock, phase and pause', () => {
  it('shows the phase and the time warning from a tick', async () => {
    const { socket } = await openPage()
    connect(socket)
    serverSends(socket, {
      type: 'phase.tick',
      phase: 'dry_run',
      elapsedMs: 32 * 60_000,
      remainingMs: 13 * 60_000,
      nudge: '10 minutes remaining',
    })
    const badge = screen.getByLabelText('Current phase').textContent ?? ''
    expect(badge).toContain('Dry run')
    expect(badge).toContain('10 minutes remaining')
  })

  it('pauses and resumes, freezing the timer and disabling the input', async () => {
    const { socket } = await openPage({ interview: makeInterview({ elapsedActiveMs: 5 * 60_000 }) })
    connect(socket, { interview: makeInterview({ elapsedActiveMs: 5 * 60_000 }) })

    fireEvent.click(screen.getByRole('button', { name: 'Pause' }))
    expect(socket.messages).toEqual([{ type: 'session.pause_resume', action: 'pause' }])
    serverSends(socket, { type: 'interview.status', status: 'paused' })

    expect(screen.getByText(/paused/i)).toBeTruthy()
    expect(input().disabled).toBe(true)
    expect(screen.getByRole('timer').textContent).toBe('40:00') // 45 min round, 5 min used
    expect(screen.getByRole('button', { name: 'Resume' })).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'Resume' }))
    serverSends(socket, { type: 'interview.status', status: 'active' })
    expect(input().disabled).toBe(false)
  })

  it('answers a flush request at once, so the server does not wait for the deadline', async () => {
    const { socket } = await openPage()
    connect(socket)
    await waitFor(() => expect(editors.editors).toHaveLength(1))
    serverSends(socket, {
      type: 'workspace.request_flush',
      turnId: 'flush-1',
      needWhiteboardPng: false,
      deadlineMs: 250,
    })
    expect(socket.messages).toHaveLength(1)
    expect(socket.messages[0]).toMatchObject({
      type: 'workspace.flush_ack',
      turnId: 'flush-1',
      clientRevision: 0,
    })
  })

  it('answers a flush request with what is in the editor right now, not what was last synced', async () => {
    const { socket } = await openPage()
    connect(socket)
    await waitFor(() => expect(editors.editors).toHaveLength(1))
    act(() => editors.last.type('def two_sum(nums, target):\n    return []\n', 2))
    // The debounce has not fired (no timer was advanced), so nothing was synced yet.
    expect(socket.messages).toHaveLength(0)
    serverSends(socket, {
      type: 'workspace.request_flush',
      turnId: 'flush-2',
      needWhiteboardPng: false,
      deadlineMs: 250,
    })
    expect(socket.messages).toHaveLength(1)
    const ack = socket.messages[0]
    expect(ack).toMatchObject({ type: 'workspace.flush_ack', turnId: 'flush-2', clientRevision: 1 })
    expect(JSON.stringify(ack)).toContain('return []')
    expect(ack).toMatchObject({ patch: { activeFilePath: 'solution.py', cursorLine: 2 } })
  })

  it('sends a chat message together with the editor text as it is at that moment', async () => {
    const { socket } = await openPage()
    connect(socket)
    await waitFor(() => expect(editors.editors).toHaveLength(1))
    act(() => editors.last.type('x = 1\n'))
    type('Does this look right?')
    fireEvent.click(screen.getByRole('button', { name: 'Send' }))
    const chat = socket.messages.find((m) => m.type === 'chat.send')
    expect(chat).toMatchObject({
      type: 'chat.send',
      text: 'Does this look right?',
      patch: { files: { 'solution.py': { content: 'x = 1\n' } } },
    })
  })
})

describe('ending the interview', () => {
  const ended = (status: 'evaluating' | 'abandoned') => ({
    interview: makeInterview({ status }),
    evaluationState: { state: 'running' } as const,
  })

  beforeEach(() => {
    window.history.replaceState(null, '', '/interviews/int-1')
  })

  it('asks first, sends the editor text with the request, and moves to the report', async () => {
    const endInterview = vi.fn<Api['endInterview']>(async () => ended('evaluating'))
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    const { socket } = await openPage({ endInterview })
    connect(socket)
    await waitFor(() => expect(editors.editors).toHaveLength(1))
    act(() => editors.last.type('x = 1\n'))

    fireEvent.click(screen.getByRole('button', { name: 'End interview' }))

    await waitFor(() => expect(endInterview).toHaveBeenCalledTimes(1))
    expect(endInterview.mock.calls[0]?.[0]).toBe('int-1')
    expect(endInterview.mock.calls[0]?.[1]).toMatchObject({
      patch: { files: { 'solution.py': { content: 'x = 1\n' } } },
    })
    // The server then tells every tab the status changed; that is what moves the page.
    serverSends(socket, { type: 'interview.status', status: 'evaluating' })
    await waitFor(() => expect(window.location.pathname).toBe('/interviews/int-1/report'))
  })

  it('does nothing when the user cancels', async () => {
    const endInterview = vi.fn<Api['endInterview']>(async () => ended('evaluating'))
    vi.spyOn(window, 'confirm').mockReturnValue(false)
    const { socket } = await openPage({ endInterview })
    connect(socket)

    fireEvent.click(screen.getByRole('button', { name: 'End interview' }))

    expect(endInterview).not.toHaveBeenCalled()
    expect(window.location.pathname).toBe('/interviews/int-1')
  })

  it('shows why it failed and lets the user try again', async () => {
    const endInterview = vi
      .fn<Api['endInterview']>()
      .mockRejectedValueOnce(new ApiError('CONFLICT', 'A completed interview cannot be ended', 409))
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    const { socket } = await openPage({ endInterview })
    connect(socket)

    fireEvent.click(screen.getByRole('button', { name: 'End interview' }))

    expect((await screen.findByRole('alert')).textContent).toContain(
      'A completed interview cannot be ended',
    )
    expect(
      (screen.getByRole('button', { name: 'End interview' }) as HTMLButtonElement).disabled,
    ).toBe(false)
    expect(window.location.pathname).toBe('/interviews/int-1')
  })

  it('goes to the report when the clock ends the interview', async () => {
    const { socket } = await openPage()
    connect(socket)
    serverSends(socket, { type: 'interview.status', status: 'evaluating' })
    await waitFor(() => expect(window.location.pathname).toBe('/interviews/int-1/report'))
  })

  it('goes straight to the report for an interview that is already over', async () => {
    await openPage({ interview: makeInterview({ status: 'completed' }) })
    await waitFor(() => expect(window.location.pathname).toBe('/interviews/int-1/report'))
  })

  it('offers no End button once the interview is over', async () => {
    const { socket } = await openPage()
    connect(socket)
    expect(screen.getByRole('button', { name: 'End interview' })).toBeTruthy()
    serverSends(socket, { type: 'interview.status', status: 'completed' })
    expect(screen.queryByRole('button', { name: 'End interview' })).toBeNull()
  })
})

describe('a design round', () => {
  const hld = () =>
    makeInterview({ roundType: 'hld', config: { durationMinutes: 45 } as InterviewDto['config'] })

  async function openDesign() {
    const { socket } = await openPage({ interview: hld() })
    connect(socket, {
      interview: hld(),
      workspace: makeWorkspace({ files: {}, activeFilePath: null }),
    })
    await waitFor(() => expect(boards.boards).toHaveLength(1))
    // The board is attached to the session once it is created.
    await screen.findByLabelText('Whiteboard')
    return socket
  }

  const sendChat = async (text: string) => {
    type(text)
    fireEvent.click(screen.getByRole('button', { name: 'Send' }))
    await waitFor(() =>
      expect(factory.last.messages.some((m) => m.type === 'chat.send')).toBe(true),
    )
  }
  const chatMessages = (socket: FakeSocket) => socket.messages.filter((m) => m.type === 'chat.send')

  it('sends the drawing as text and as a picture with the message', async () => {
    const socket = await openDesign()
    act(() => boards.last.draw('Load balancer'))
    await sendChat('Here is my first sketch')
    expect(chatMessages(socket)).toHaveLength(1)
    expect(chatMessages(socket)[0]).toMatchObject({
      type: 'chat.send',
      text: 'Here is my first sketch',
      whiteboardPngBase64: 'PNG-v2',
      patch: { whiteboardSceneVersion: 2 },
    })
  })

  it('sends no picture again while the drawing has not changed, and a new one after an edit', async () => {
    const socket = await openDesign()
    act(() => boards.last.draw('Load balancer'))
    await sendChat('first')
    act(() =>
      socket.receive({
        type: 'turn.committed',
        candidateTurn: makeTurn(0, { role: 'candidate', contentText: 'first' }),
      }),
    )
    serverSends(socket, {
      type: 'ai.turn_complete',
      turn: makeTurn(1, { contentText: 'ok' }),
    })
    await sendChat('second')
    expect(chatMessages(socket)[1]).not.toHaveProperty('whiteboardPngBase64')
    act(() => boards.last.draw('Cache'))
    serverSends(socket, {
      type: 'turn.committed',
      candidateTurn: makeTurn(2, { role: 'candidate', contentText: 'second' }),
    })
    serverSends(socket, {
      type: 'ai.turn_complete',
      turn: makeTurn(3, { contentText: 'sure' }),
    })
    await sendChat('third')
    expect(chatMessages(socket)[2]).toMatchObject({ whiteboardPngBase64: 'PNG-v3' })
    expect(boards.last.exports).toBe(2)
  })

  it('sends a picture again when the server could not use the first one', async () => {
    const socket = await openDesign()
    act(() => boards.last.draw('Load balancer'))
    await sendChat('first')
    serverSends(socket, {
      type: 'error',
      code: 'VALIDATION_ERROR',
      message: 'rejected',
      recoverable: true,
    })
    await sendChat('first, again')
    expect(chatMessages(socket)[1]).toMatchObject({ whiteboardPngBase64: 'PNG-v2' })
  })

  it('answers a flush request with a picture only when the server asks for one', async () => {
    const socket = await openDesign()
    act(() => boards.last.draw('Queue'))
    serverSends(socket, {
      type: 'workspace.request_flush',
      turnId: 'flush-1',
      needWhiteboardPng: false,
      deadlineMs: 250,
    })
    serverSends(socket, {
      type: 'workspace.request_flush',
      turnId: 'flush-2',
      needWhiteboardPng: true,
      deadlineMs: 250,
    })
    await waitFor(() =>
      expect(socket.messages.filter((m) => m.type === 'workspace.flush_ack')).toHaveLength(2),
    )
    const acks = socket.messages.filter((m) => m.type === 'workspace.flush_ack')
    expect(acks[0]).not.toHaveProperty('whiteboardPngBase64')
    expect(acks[1]).toMatchObject({ turnId: 'flush-2', whiteboardPngBase64: 'PNG-v2' })
    expect(acks[1]).toMatchObject({ patch: { whiteboardSceneVersion: 2 } })
  })

  it('sends a message without a picture when the board is empty', async () => {
    const socket = await openDesign()
    await sendChat('Let me think about requirements first')
    expect(chatMessages(socket)[0]).not.toHaveProperty('whiteboardPngBase64')
  })
})

describe('accessibility', () => {
  it('has no automated violations in a coding round with a conversation', async () => {
    const turns = [
      makeTurn(0, { role: 'interviewer', contentText: 'Welcome. Here is Two Sum.' }),
      makeTurn(1, { role: 'candidate', contentText: 'Can the array contain duplicates?' }),
    ]
    const { socket } = await openPage({ turns })
    connect(socket)
    await screen.findByLabelText('Your message')
    expect(await screen.findAllByTestId('turn')).toHaveLength(turns.length)
    expect(await axeViolations()).toEqual([])
  })

  it('has no automated violations in a design round', async () => {
    const hldInterview = makeInterview({
      roundType: 'hld',
      config: { durationMinutes: 45 } as InterviewDto['config'],
    })
    const { socket } = await openPage({ interview: hldInterview })
    connect(socket, {
      interview: hldInterview,
      workspace: makeWorkspace({ files: {}, activeFilePath: null }),
    })
    await screen.findByLabelText('Whiteboard')
    expect(await axeViolations()).toEqual([])
  })
})
