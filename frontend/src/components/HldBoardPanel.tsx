// The workspace of a system-design round (PLAN P9.1, P9.2): a whiteboard and four note tabs.
//
// Like the code editors, both are uncontrolled. Excalidraw holds the drawing and the notes live in
// a ref beside it; everything reaches the server through `EditorSync.snapshot()`, which a chat
// message, the server's flush request and the debounced sync all use.
import { useCallback, useEffect, useRef, useState } from 'react'
import type { WorkspaceState } from '@ip/shared'
import { EditorSync } from '../editor/editorSync'
import type { InterviewSessionControls } from '../hooks/useInterviewSession'
import type { TimerApi } from '../services/interviewSocket'
import type { Board, BoardFactory } from '../whiteboard/types'
import { currentScheme, useThemeStore } from '../stores/themeStore'

export interface HldNoteTab {
  /** The key in the workspace's `notes`. */
  name: string
  label: string
  placeholder: string
}

export const HLD_NOTE_TABS: readonly HldNoteTab[] = [
  {
    name: 'requirements',
    label: 'Requirements',
    placeholder: 'Functional requirements, non-functional goals, what is out of scope…',
  },
  {
    name: 'estimation',
    label: 'Estimation',
    placeholder: 'Back-of-envelope numbers: traffic, storage, bandwidth, and how you got them…',
  },
  {
    name: 'api',
    label: 'API',
    placeholder: 'The main calls: method, path or name, parameters, what comes back…',
  },
  {
    name: 'data-model',
    label: 'Data model',
    placeholder: 'The main entities, their keys and relationships, and where each one lives…',
  },
]

const BOARD_TAB = 'board'

export interface HldBoardPanelProps {
  interviewId: string
  /** Where the board and the notes start. Later changes to the store do not move them. */
  initialWorkspace: WorkspaceState
  controls: Pick<InterviewSessionControls, 'syncWorkspace' | 'attachEditor'>
  createBoard: BoardFactory
  timers?: TimerApi
}

function startingNotes(workspace: WorkspaceState): Record<string, string> {
  const notes: Record<string, string> = {}
  for (const tab of HLD_NOTE_TABS) notes[tab.name] = workspace.notes[tab.name] ?? ''
  return notes
}

export function HldBoardPanel(props: HldBoardPanelProps) {
  const { interviewId, createBoard } = props
  const [tab, setTab] = useState<string>(BOARD_TAB)
  const [notes, setNotes] = useState(() => startingNotes(props.initialWorkspace))
  const [ready, setReady] = useState(false)
  const [loadError, setLoadError] = useState<string | null>(null)

  const containerRef = useRef<HTMLDivElement>(null)
  const syncRef = useRef<EditorSync | null>(null)
  const boardRef = useRef<Board | null>(null)
  const theme = useThemeStore((state) => state.theme)
  const notesRef = useRef(notes)
  notesRef.current = notes
  const latest = useRef({ props })
  latest.current = { props }

  useEffect(() => {
    boardRef.current?.setTheme(currentScheme())
  }, [theme])

  useEffect(() => {
    const container = containerRef.current
    if (!container) return
    let cancelled = false
    let board: Board | null = null
    let sync: EditorSync | null = null
    let unsubscribe: (() => void) | null = null

    createBoard(container, {
      initialElements: latest.current.props.initialWorkspace.whiteboardElements,
      theme: currentScheme(),
    })
      .then((created) => {
        if (cancelled) {
          created.dispose()
          return
        }
        board = created
        boardRef.current = created
        sync = new EditorSync({
          timers: latest.current.props.timers,
          source: {
            // A design round has no files: the notes and the board are its whole workspace.
            files: () => ({}),
            activePath: () => null,
            cursorLine: () => null,
            notes: () => notesRef.current,
            whiteboard: () => created.content(),
            whiteboardPng: () => created.exportPng(),
          },
          send: (patch, revision) => latest.current.props.controls.syncWorkspace(patch, revision),
        })
        syncRef.current = sync
        unsubscribe = created.onChange(() => sync?.markChanged())
        latest.current.props.controls.attachEditor(sync)
        setReady(true)
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setLoadError(err instanceof Error ? err.message : 'Could not load the whiteboard')
        }
      })

    return () => {
      cancelled = true
      unsubscribe?.()
      latest.current.props.controls.attachEditor(null)
      sync?.dispose()
      board?.dispose()
      boardRef.current = null
      syncRef.current = null
    }
    // The board is created once for this interview; everything it needs later is read from refs.
  }, [interviewId, createBoard])

  const changeNote = useCallback((name: string, text: string) => {
    setNotes((current) => ({ ...current, [name]: text }))
    notesRef.current = { ...notesRef.current, [name]: text }
    syncRef.current?.markChanged()
  }, [])

  const note = HLD_NOTE_TABS.find((t) => t.name === tab)

  return (
    <section className="ide hld-ide" aria-label="Design workspace">
      <div className="hld-ide__tabs" role="tablist" aria-label="Workspace tabs">
        <button
          type="button"
          role="tab"
          aria-selected={tab === BOARD_TAB}
          className={`tab${tab === BOARD_TAB ? ' tab--active' : ''}`}
          onClick={() => setTab(BOARD_TAB)}
        >
          Whiteboard
        </button>
        {HLD_NOTE_TABS.map((t) => (
          <button
            key={t.name}
            type="button"
            role="tab"
            aria-selected={tab === t.name}
            className={`tab${tab === t.name ? ' tab--active' : ''}`}
            onClick={() => setTab(t.name)}
          >
            {t.label}
            {notes[t.name]?.trim() ? <span className="tab__changed"> ·</span> : null}
          </button>
        ))}
      </div>

      {loadError && <p role="alert">Could not load the whiteboard: {loadError}</p>}
      {tab === BOARD_TAB && !ready && !loadError && (
        <p className="muted ide__waiting">Loading the whiteboard…</p>
      )}
      {tab === BOARD_TAB && ready && (
        <p className="muted hld-ide__hint">
          Draw the components and the arrows between them, and label both. Open the library (the
          book icon) for system design shapes. The interviewer reads what you draw.
        </p>
      )}

      <div
        className="hld-ide__board"
        ref={containerRef}
        role="region"
        aria-label="Whiteboard"
        hidden={tab !== BOARD_TAB}
      />

      {note && (
        <textarea
          className="hld-ide__notes"
          value={notes[note.name] ?? ''}
          onChange={(e) => changeNote(note.name, e.target.value)}
          placeholder={note.placeholder}
          aria-label={`${note.label} notes`}
          spellCheck
        />
      )}
    </section>
  )
}
