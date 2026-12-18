import { memo, useEffect, useRef, useState, type KeyboardEvent } from 'react'
import type { TurnDto } from '@ip/shared'
import type { InterviewSessionControls } from '../hooks/useInterviewSession'
import { lastTurnIndexOf, useChatStreamStore } from '../stores/chatStreamStore'
import { useSessionStore } from '../stores/sessionStore'
import { ConnectionBanner } from './ConnectionBanner'
import { InterviewTimer } from './InterviewTimer'
import { PhaseBadge } from './PhaseBadge'
import { VoiceBar } from './VoiceBar'

type Controls = Pick<
  InterviewSessionControls,
  'sendMessage' | 'stop' | 'retry' | 'pauseResume' | 'endInterview' | 'voice'
>

const ROLE_LABEL: Record<string, string> = {
  interviewer: 'Interviewer',
  candidate: 'You',
  system: 'System',
}

/** One saved turn. Memoised: a streamed delta must not re-render the history. */
const TurnBubble = memo(function TurnBubble({ turn }: { turn: TurnDto }) {
  return (
    <article className={`bubble bubble--${turn.role}`} data-testid="turn">
      <header className="bubble__role">
        {ROLE_LABEL[turn.role] ?? turn.role}
        {turn.interrupted && <span className="bubble__tag">stopped</span>}
      </header>
      <p className="bubble__text">{turn.contentText}</p>
    </article>
  )
})

/** The reply that is still arriving. The only component that re-renders on each delta. */
function DraftBubble() {
  const draft = useChatStreamStore((s) => s.draft)
  if (!draft) return null
  return (
    <article
      className="bubble bubble--interviewer bubble--draft"
      data-testid="draft"
      aria-busy="true"
    >
      <header className="bubble__role">Interviewer</header>
      {draft.text === '' ? (
        <p
          className="bubble__text bubble__typing"
          role="status"
          aria-label="The interviewer is typing"
        >
          …
        </p>
      ) : (
        <p className="bubble__text">{draft.text}</p>
      )}
    </article>
  )
}

function PendingBubble() {
  const pending = useChatStreamStore((s) => s.pending)
  if (!pending) return null
  return (
    <article className="bubble bubble--candidate bubble--pending" data-testid="pending">
      <header className="bubble__role">
        You<span className="bubble__tag">sending</span>
      </header>
      <p className="bubble__text">{pending.text}</p>
    </article>
  )
}

function History() {
  const turns = useChatStreamStore((s) => s.turns)
  const draftLength = useChatStreamStore((s) => s.draft?.text.length ?? -1)
  const hasPending = useChatStreamStore((s) => s.pending !== null)
  const logRef = useRef<HTMLDivElement>(null)
  const stickToBottom = useRef(true)

  // Follow the conversation unless the user scrolled up to read something.
  useEffect(() => {
    const el = logRef.current
    if (el && stickToBottom.current) el.scrollTop = el.scrollHeight
  }, [turns.length, draftLength, hasPending])

  return (
    <div
      ref={logRef}
      className="chat__log"
      role="log"
      tabIndex={0}
      aria-label="Conversation"
      aria-live="polite"
      onScroll={(e) => {
        const el = e.currentTarget
        stickToBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 48
      }}
    >
      {turns.map((turn) => (
        <TurnBubble key={turn.id} turn={turn} />
      ))}
      <PendingBubble />
      <DraftBubble />
    </div>
  )
}

const RETRYABLE = new Set(['PROVIDER_FAILED', 'PROVIDER_UNAVAILABLE', 'INTERNAL_ERROR'])

function ErrorBar({ controls }: { controls: Controls }) {
  const error = useChatStreamStore((s) => s.error)
  // Retrying makes sense only while the candidate is the last one to have spoken.
  const canRetry = useChatStreamStore((s) => {
    const last = s.turns.find((t) => t.turnIndex === lastTurnIndexOf(s.turns))
    return !last || last.role === 'candidate'
  })
  if (!error) return null
  return (
    <div className="banner banner--warning chat__error" role="alert">
      <p>{error.message}</p>
      <div className="banner__actions">
        {error.recoverable && RETRYABLE.has(error.code) && canRetry && (
          <button type="button" className="button button--small" onClick={controls.retry}>
            Retry
          </button>
        )}
        <button
          type="button"
          className="button button--small"
          onClick={() => useChatStreamStore.getState().setError(null)}
        >
          Dismiss
        </button>
      </div>
    </div>
  )
}

function Composer({ controls }: { controls: Controls }) {
  const [text, setText] = useState('')
  const streaming = useChatStreamStore((s) => s.draft !== null)
  const sending = useChatStreamStore((s) => s.pending !== null)
  const rejectedText = useChatStreamStore((s) => s.rejectedText)
  const status = useSessionStore((s) => s.status)
  const connection = useSessionStore((s) => s.connection)

  // The server refused the message: put it back so nothing the user typed is lost.
  useEffect(() => {
    if (rejectedText === null) return
    setText((current) => (current === '' ? rejectedText : current))
    useChatStreamStore.getState().setRejectedText(null)
  }, [rejectedText])

  const live = status === 'active' && connection === 'open'
  const canSend = live && !streaming && !sending && text.trim() !== ''

  function submit(): void {
    if (!canSend) return
    if (controls.sendMessage(text)) setText('')
  }

  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>): void {
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault()
      submit()
    }
  }

  return (
    <form
      className="composer"
      onSubmit={(e) => {
        e.preventDefault()
        submit()
      }}
    >
      <label htmlFor="chat-input" className="visually-hidden">
        Your message
      </label>
      <textarea
        id="chat-input"
        rows={3}
        value={text}
        disabled={!live}
        placeholder={
          live ? 'Type your answer. Enter sends, Shift+Enter adds a line.' : 'Not connected'
        }
        onChange={(e) => setText(e.target.value)}
        onKeyDown={onKeyDown}
      />
      {streaming ? (
        <button type="button" className="button button--danger" onClick={controls.stop}>
          Stop
        </button>
      ) : (
        <button type="submit" className="button button--primary" disabled={!canSend}>
          Send
        </button>
      )}
    </form>
  )
}

function PauseButton({ controls }: { controls: Controls }) {
  const status = useSessionStore((s) => s.status)
  const connection = useSessionStore((s) => s.connection)
  if ((status !== 'active' && status !== 'paused') || connection !== 'open') return null
  const pausing = status === 'active'
  return (
    <button
      type="button"
      className="button button--small"
      onClick={() => controls.pauseResume(pausing ? 'pause' : 'resume')}
    >
      {pausing ? 'Pause' : 'Resume'}
    </button>
  )
}

/** Ends the round and goes to the report. Asks first: it cannot be undone. */
function EndButton({ controls }: { controls: Controls }) {
  const status = useSessionStore((s) => s.status)
  const [ending, setEnding] = useState(false)
  if (status !== 'active' && status !== 'paused') return null

  async function end(): Promise<void> {
    const ok = window.confirm(
      'End the interview now? The interviewer will review it and write your scorecard.',
    )
    if (!ok) return
    setEnding(true)
    // On success the server's status change takes the page to the report.
    if (!(await controls.endInterview())) setEnding(false)
  }

  return (
    <button
      type="button"
      className="button button--small button--danger"
      disabled={ending}
      onClick={() => void end()}
    >
      {ending ? 'Ending…' : 'End interview'}
    </button>
  )
}

export function InterviewChatPanel({ controls }: { controls: Controls }) {
  const connection = useSessionStore((s) => s.connection)
  const status = useSessionStore((s) => s.status)
  const voiceLive = connection === 'open' && status === 'active'
  return (
    <section className="chat" aria-label="Interviewer chat">
      <header className="chat__header">
        <PhaseBadge />
        <InterviewTimer />
        <PauseButton controls={controls} />
        <EndButton controls={controls} />
      </header>
      <ConnectionBanner />
      <History />
      <ErrorBar controls={controls} />
      <VoiceBar voice={controls.voice} live={voiceLive} />
      <Composer controls={controls} />
    </section>
  )
}
