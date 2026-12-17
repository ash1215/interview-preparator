// Connects one interview page to the backend: loads the interview over REST, opens the managed
// socket, and routes every server message into the stores.
import { useCallback, useEffect, useRef, useState } from 'react'
import type { WorkspacePatch, WsClientMessage, WsServerMessage } from '@ip/shared'
import type { EditorSync } from '../editor/editorSync'
import { ApiError, api as defaultApi, type Api } from '../services/api'
import {
  ManagedSocket,
  interviewSocketUrl,
  type ManagedSocketOptions,
} from '../services/interviewSocket'
import { lastTurnIndexOf, useChatStreamStore } from '../stores/chatStreamStore'
import { useSessionStore } from '../stores/sessionStore'
import { useWorkspaceStore } from '../stores/workspaceStore'
import { resetInterviewStores } from '../stores'
import { VoiceController, type WorkspaceSnapshot } from '../voice/voiceController'

/** Voice errors go to the voice bar, not the chat's error bar. */
const VOICE_ERROR_CODES = new Set(['STT_UNAVAILABLE', 'TTS_UNAVAILABLE', 'VAD_UNAVAILABLE'])

/** The editor's text and drawing as they are now. The picture is drawn first, then the text is read. */
async function captureWorkspaceFrom(editor: EditorSync | null): Promise<WorkspaceSnapshot> {
  if (!editor) return {}
  const png = editor.hasWhiteboard ? await editor.whiteboardPng(true) : null
  const current = editor.snapshot()
  return {
    ...(current ? { patch: current.patch } : {}),
    ...(png ? { whiteboardPngBase64: png } : {}),
  }
}

export type LoadState = 'loading' | 'ready' | 'not_found' | 'error'

/** The part of the REST client the session uses. The tests give it a smaller `getInterview`. */
export interface SessionApi {
  getInterview(
    id: string,
  ): Promise<Pick<Awaited<ReturnType<Api['getInterview']>>, 'interview' | 'turns'>>
  getProblem: Api['getProblem']
  execute: Api['execute']
  endInterview: Api['endInterview']
}

/** Everything that touches the outside world, so tests can replace it. */
export interface SessionDeps {
  api?: SessionApi
  socket?: Pick<ManagedSocketOptions, 'createSocket' | 'timers' | 'random' | 'recovery'>
  now?: () => number
  newId?: () => string
  /** Replaceable in tests: the voice controller (microphone, audio output, browser speech). */
  voice?: VoiceController
}

export interface InterviewSessionControls {
  load: LoadState
  loadError: string | null
  /** Returns `false` when the message was not sent (offline, not active, or a reply is in flight). */
  sendMessage(text: string): boolean
  stop(): void
  retry(): void
  pauseResume(action: 'pause' | 'resume'): void
  /**
   * Ends the interview and starts the scorecard, sending the editor's text with the request.
   * Resolves `true` when the server accepted it; the page then moves to the report. A failure is
   * shown in the chat's error bar and resolves `false`.
   */
  endInterview(): Promise<boolean>
  /** Sends the editor's text to the server. Returns `false` when offline (the editor keeps it pending). */
  syncWorkspace(patch: WorkspacePatch, clientRevision: number): boolean
  /**
   * Registers the code editor's sync. With one attached, a chat message carries the editor's text
   * as it is at that moment, and the server's flush request is answered from it.
   */
  attachEditor(sync: EditorSync | null): void
  /** Push-to-talk, hands-free, barge-in and reply audio for this interview (see `VoiceController`). */
  voice: VoiceController
}

export function useInterviewSession(
  interviewId: string,
  deps: SessionDeps = {},
): InterviewSessionControls {
  const [load, setLoad] = useState<LoadState>('loading')
  const [loadError, setLoadError] = useState<string | null>(null)
  const socketRef = useRef<ManagedSocket | undefined>(undefined)
  const editorRef = useRef<EditorSync | null>(null)
  const depsRef = useRef(deps)
  depsRef.current = deps
  // Set once the send function below exists; voice uses it to send words heard in the browser.
  const sendTextRef = useRef<(text: string) => boolean>(() => false)
  const [voice] = useState<VoiceController>(
    () =>
      deps.voice ??
      new VoiceController({
        send: (message: WsClientMessage) => socketRef.current?.send(message) ?? false,
        sendBinary: (frame) => socketRef.current?.sendBinary(frame) ?? false,
        captureWorkspace: () => captureWorkspaceFrom(editorRef.current),
        sendText: (text) => sendTextRef.current(text),
      }),
  )
  useEffect(() => () => voice.dispose(), [voice])

  useEffect(() => {
    const d = depsRef.current
    const api = d.api ?? defaultApi
    const now = d.now ?? Date.now
    let cancelled = false
    resetInterviewStores()
    setLoad('loading')
    setLoadError(null)

    const chat = useChatStreamStore
    const session = useSessionStore
    const workspace = useWorkspaceStore

    function sendPending(): void {
      const pending = chat.getState().pending
      if (!pending) return
      const editor = editorRef.current
      const transmit = (png: string | null): void => {
        const current = editor?.snapshot()
        socketRef.current?.send({
          type: 'chat.send',
          clientTurnId: pending.clientTurnId,
          text: pending.text,
          ...(current ? { patch: current.patch } : {}),
          ...(png ? { whiteboardPngBase64: png } : {}),
        })
      }
      // The first try may have died with the connection, so the picture goes again.
      if (editor?.hasWhiteboard) void editor.whiteboardPng(true).then(transmit)
      else transmit(null)
    }

    function handle(message: WsServerMessage): void {
      switch (message.type) {
        case 'session.state':
          chat.getState().applySessionState(message)
          session.getState().setInterview(message.interview, now())
          workspace.getState().setWorkspace(message.workspace)
          voice.syncFromServer(message.interview.voice)
          // A message sent just before the connection dropped is sent again. The server ignores
          // a `clientTurnId` it has already seen, so this cannot make a duplicate turn.
          sendPending()
          break
        case 'turn.committed':
          chat.getState().turnCommitted(message.candidateTurn)
          break
        case 'ai.turn_start':
          chat.getState().aiTurnStart(message.turnId)
          voice.onServerMessage(message)
          break
        case 'voice.vad_status':
        case 'voice.transcript':
        case 'ai.tts_sentence':
          voice.onServerMessage(message)
          break
        case 'ai.text_delta':
          chat.getState().aiTextDelta(message.turnId, message.delta)
          break
        case 'ai.turn_complete':
          chat.getState().aiTurnComplete(message.turn)
          break
        case 'ai.turn_interrupted':
          chat.getState().aiTurnInterrupted(message.turnId, message.partialText, interviewId, now())
          break
        case 'phase.tick':
          session.getState().applyTick(message, now())
          break
        case 'interview.status':
          session.getState().setStatus(message.status, now())
          break
        case 'workspace.request_flush': {
          // Read the editor now, so the turn sees the last keystroke even if the debounce has
          // not fired. Without an editor there is nothing unsaved and the answer is immediate.
          const editor = editorRef.current
          const answer = (png: string | null): void => {
            const current = editor?.snapshot()
            socketRef.current?.send({
              type: 'workspace.flush_ack',
              turnId: message.turnId,
              clientRevision: current?.revision ?? 0,
              ...(current ? { patch: current.patch } : {}),
              ...(png ? { whiteboardPngBase64: png } : {}),
            })
          }
          if (editor?.hasWhiteboard && message.needWhiteboardPng) {
            void editor.whiteboardPng(true).then(answer)
          } else {
            answer(null)
          }
          break
        }
        case 'error': {
          if (VOICE_ERROR_CODES.has(message.code)) {
            voice.onServerMessage(message)
            break
          }
          const { pending } = chat.getState()
          if (pending) {
            // The server never accepted this message. Give the text back to the user.
            chat.getState().setPending(null)
            chat.getState().setRejectedText(pending.text)
            // A picture sent with it was not used; the next message must bring one again.
            editorRef.current?.resetWhiteboardExport()
          }
          chat.getState().setError({
            code: message.code,
            message: message.message,
            recoverable: message.recoverable,
          })
          break
        }
        default:
          break
      }
    }

    api
      .getInterview(interviewId)
      .then(({ interview, turns }) => {
        if (cancelled) return
        session.getState().setInterview(interview, now())
        chat.getState().seedTurns(turns)
        setLoad('ready')

        const socket = new ManagedSocket({
          ...d.socket,
          url: () => interviewSocketUrl(interviewId, lastTurnIndexOf(chat.getState().turns)),
          onMessage: handle,
          onBinary: (data) => voice.onBinary(data),
          onStatus: (status) => session.getState().setConnection(status, now()),
        })
        socketRef.current = socket
        socket.connect()
      })
      .catch((err: unknown) => {
        if (cancelled) return
        if (err instanceof ApiError && err.status === 404) {
          setLoad('not_found')
        } else {
          setLoad('error')
          setLoadError(err instanceof Error ? err.message : 'Could not load the interview')
        }
      })

    return () => {
      cancelled = true
      socketRef.current?.close()
      socketRef.current = undefined
      resetInterviewStores()
    }
  }, [interviewId, voice])

  const sendMessage = useCallback((text: string): boolean => {
    const trimmed = text.trim()
    const chat = useChatStreamStore.getState()
    const session = useSessionStore.getState()
    if (trimmed === '' || chat.pending || chat.draft) return false
    if (session.status !== 'active' || session.connection !== 'open') return false

    const clientTurnId = (depsRef.current.newId ?? (() => crypto.randomUUID()))()
    chat.setPending({ clientTurnId, text: trimmed })
    chat.setRejectedText(null)
    chat.setError(null)
    const editor = editorRef.current
    const transmit = (png: string | null): boolean => {
      // Read after the picture is drawn, so the text and the picture show the same drawing.
      const current = editor?.snapshot()
      const sent =
        socketRef.current?.send({
          type: 'chat.send',
          clientTurnId,
          text: trimmed,
          ...(current ? { patch: current.patch } : {}),
          ...(png ? { whiteboardPngBase64: png } : {}),
        }) ?? false
      if (!sent) {
        chat.setPending(null)
        editor?.resetWhiteboardExport()
      }
      return sent
    }
    if (editor?.hasWhiteboard) {
      // Drawing the picture takes a moment, so the message is on its way rather than sent.
      void editor.whiteboardPng().then(transmit)
      return true
    }
    return transmit(null)
  }, [])

  const stop = useCallback(() => {
    socketRef.current?.send({ type: 'chat.stop' })
  }, [])

  const retry = useCallback(() => {
    useChatStreamStore.getState().setError(null)
    socketRef.current?.send({ type: 'chat.retry' })
  }, [])

  const pauseResume = useCallback((action: 'pause' | 'resume') => {
    socketRef.current?.send({ type: 'session.pause_resume', action })
  }, [])

  const endInterview = useCallback(async (): Promise<boolean> => {
    const api = depsRef.current.api ?? defaultApi
    const current = editorRef.current?.snapshot()
    try {
      await api.endInterview(interviewId, current ? { patch: current.patch } : {})
      return true
    } catch (err) {
      useChatStreamStore.getState().setError({
        code:
          err instanceof ApiError && err.code !== 'NETWORK' && err.code !== 'BAD_RESPONSE'
            ? err.code
            : 'INTERNAL_ERROR',
        message: err instanceof Error ? err.message : 'Could not end the interview',
        recoverable: false,
      })
      return false
    }
  }, [interviewId])

  const syncWorkspace = useCallback(
    (patch: WorkspacePatch, clientRevision: number): boolean =>
      socketRef.current?.send({ type: 'workspace.sync', clientRevision, patch }) ?? false,
    [],
  )

  const attachEditor = useCallback((sync: EditorSync | null) => {
    editorRef.current = sync
  }, [])

  sendTextRef.current = sendMessage

  return {
    load,
    loadError,
    sendMessage,
    stop,
    retry,
    pauseResume,
    endInterview,
    syncWorkspace,
    attachEditor,
    voice,
  }
}
