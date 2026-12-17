// Conversation state: persisted turns, the reply being streamed, the message waiting for the
// server to accept it, and the last error. Components subscribe through selectors, so a streamed
// delta re-renders only the draft bubble (DESIGN §10).
import { create } from 'zustand'
import type { ErrorCode, TurnDto, WsServerMessage } from '@ip/shared'

export interface Draft {
  turnId: string
  text: string
}

export interface PendingMessage {
  clientTurnId: string
  text: string
}

export interface ChatError {
  code: ErrorCode
  message: string
  recoverable: boolean
}

type SessionStateMessage = Extract<WsServerMessage, { type: 'session.state' }>

/** Adds `incoming` to `existing`. A turn with the same index replaces the old one. Sorted by index. */
export function mergeTurns(existing: readonly TurnDto[], incoming: readonly TurnDto[]): TurnDto[] {
  if (incoming.length === 0) return existing as TurnDto[]
  const byIndex = new Map<number, TurnDto>()
  for (const turn of existing) byIndex.set(turn.turnIndex, turn)
  for (const turn of incoming) byIndex.set(turn.turnIndex, turn)
  return [...byIndex.values()].sort((a, b) => a.turnIndex - b.turnIndex)
}

export function lastTurnIndexOf(turns: readonly TurnDto[]): number {
  let max = -1
  for (const turn of turns) if (turn.turnIndex > max) max = turn.turnIndex
  return max
}

interface ChatStreamState {
  turns: TurnDto[]
  draft: Draft | null
  pending: PendingMessage | null
  error: ChatError | null
  /** Text of a message the server refused, to put back in the input box. */
  rejectedText: string | null

  reset(): void
  /** Turns loaded over REST before the socket connects. */
  seedTurns(turns: readonly TurnDto[]): void
  applySessionState(message: SessionStateMessage): void
  setPending(pending: PendingMessage | null): void
  setError(error: ChatError | null): void
  setRejectedText(text: string | null): void
  turnCommitted(turn: TurnDto): void
  aiTurnStart(turnId: string): void
  aiTextDelta(turnId: string, delta: string): void
  aiTurnComplete(turn: TurnDto): void
  aiTurnInterrupted(turnId: string, partialText: string, interviewId: string, now: number): void
}

const INITIAL: Pick<ChatStreamState, 'turns' | 'draft' | 'pending' | 'error' | 'rejectedText'> = {
  turns: [],
  draft: null,
  pending: null,
  error: null,
  rejectedText: null,
}

export const useChatStreamStore = create<ChatStreamState>()((set) => ({
  ...INITIAL,

  reset: () => set({ ...INITIAL }),

  seedTurns: (turns) => set((s) => ({ turns: mergeTurns(s.turns, turns) })),

  applySessionState: (message) =>
    set((s) => {
      const turns = mergeTurns(s.turns, message.missedTurns)
      // The server is the authority on whether a reply is in flight, and on how much of it exists.
      const draft: Draft | null = message.activeTurnId
        ? { turnId: message.activeTurnId, text: message.activeStreamBuffer ?? '' }
        : null
      // A message we sent just before the connection dropped may have been saved after all.
      const accepted =
        s.pending !== null &&
        message.missedTurns.some((t) => t.role === 'candidate' && t.contentText === s.pending?.text)
      return { turns, draft, pending: accepted ? null : s.pending }
    }),

  setPending: (pending) => set({ pending }),

  setError: (error) => set({ error }),

  setRejectedText: (rejectedText) => set({ rejectedText }),

  turnCommitted: (turn) =>
    set((s) => ({
      turns: mergeTurns(s.turns, [turn]),
      pending: turn.role === 'candidate' ? null : s.pending,
    })),

  aiTurnStart: (turnId) => set({ draft: { turnId, text: '' }, error: null }),

  aiTextDelta: (turnId, delta) =>
    set((s) => {
      if (s.draft === null) return { draft: { turnId, text: delta } }
      // A late delta of an earlier reply must not leak into the current one.
      if (s.draft.turnId !== turnId) return s
      return { draft: { turnId, text: s.draft.text + delta } }
    }),

  aiTurnComplete: (turn) =>
    set((s) => ({
      turns: mergeTurns(s.turns, [turn]),
      draft: s.draft?.turnId === turn.id ? null : s.draft,
    })),

  aiTurnInterrupted: (turnId, partialText, interviewId, now) =>
    set((s) => {
      const draft = s.draft?.turnId === turnId ? null : s.draft
      // The server keeps a partial reply as a turn, with the next index. Show it the same way
      // until the stored turn arrives (it replaces this one, having the same index).
      if (partialText.trim() === '' || s.turns.some((t) => t.id === turnId)) return { draft }
      const partial: TurnDto = {
        id: turnId,
        interviewId,
        turnIndex: lastTurnIndexOf(s.turns) + 1,
        role: 'interviewer',
        inputMode: 'text',
        contentText: partialText,
        snapshotId: null,
        interrupted: true,
        metrics: null,
        createdAt: now,
      }
      return { draft, turns: mergeTurns(s.turns, [partial]) }
    }),
}))
