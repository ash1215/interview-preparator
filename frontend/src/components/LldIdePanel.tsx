// The editor of a low-level design round (PLAN P8.1, P8.4, P8.6): a flat file tree whose rows are
// tabs onto Monaco models, a UML tab with a live Mermaid preview, the run buttons the round's
// settings allow, and the console.
//
// Like the DSA panel the editor is uncontrolled: Monaco holds the text of every file, and the
// diagram text lives in a ref beside it. Both reach the server through `EditorSync.snapshot()`.
import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { Panel, PanelGroup, PanelResizeHandle } from 'react-resizable-panels'
import {
  hasLldTests,
  lldFacadeFile,
  type ExecutionResult,
  type LldRoundConfig,
  type ProblemDto,
  type RunKind,
  type WorkspaceState,
} from '@ip/shared'
import { EditorSync } from '../editor/editorSync'
import { fileNameProblem, languageForPath, newFileContent } from '../editor/lldFiles'
import {
  CLASS_DIAGRAM_TEMPLATE,
  SEQUENCE_DIAGRAM_TEMPLATE,
  renderMermaidLazy,
  svgDataUrl,
  type MermaidRenderer,
} from '../editor/mermaid'
import type { CodeEditor, CodeEditorFactory } from '../editor/types'
import type { InterviewSessionControls } from '../hooks/useInterviewSession'
import type { Api } from '../services/api'
import { ApiError } from '../services/api'
import type { TimerApi } from '../services/interviewSocket'
import { currentScheme, useThemeStore } from '../stores/themeStore'
import { useWorkspaceStore } from '../stores/workspaceStore'
import { ConsolePanel } from './ConsolePanel'
import { createLazyMonacoEditor } from './MonacoIdePanel'

/** How long the diagram text must stay unchanged before it is drawn again. */
export const UML_RENDER_DEBOUNCE_MS = 400

export interface LldIdePanelProps {
  interviewId: string
  problem: ProblemDto | null
  config: Pick<
    LldRoundConfig,
    'language' | 'codeExpectation' | 'concurrencyMode' | 'umlExpectation'
  >
  /** Where the editor starts. Later changes to the store do not move the editor. */
  initialWorkspace: WorkspaceState
  controls: Pick<InterviewSessionControls, 'syncWorkspace' | 'attachEditor'>
  api: Pick<Api, 'execute'>
  /** `false` while the interview is paused or over: the code can be read but not run. */
  canRun: boolean
  createEditor?: CodeEditorFactory
  timers?: TimerApi
  renderMermaid?: MermaidRenderer
}

interface FileEntry {
  path: string
  language: string
}

type StageView = 'code' | 'uml'
type NameEdit = { kind: 'new' | 'rename'; path: string; value: string }
type Preview =
  | { kind: 'empty' }
  | { kind: 'drawing' }
  | { kind: 'svg'; svg: string }
  | { kind: 'error'; message: string }

const realTimers: TimerApi = {
  set: (fn, ms) => setTimeout(fn, ms),
  clear: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
}

function describeRunError(err: unknown): string {
  if (err instanceof ApiError) {
    if (err.code === 'CONFLICT') return 'A run is already in progress. Wait for it to finish.'
    if (err.code === 'SANDBOX_UNAVAILABLE') {
      return 'The code sandbox is not running. Start Piston (see docker/piston/README.md) and try again.'
    }
    return err.message
  }
  return err instanceof Error ? err.message : 'The run failed.'
}

export function LldIdePanel(props: LldIdePanelProps) {
  const { interviewId, problem, config, api, canRun } = props
  const createEditor = props.createEditor ?? createLazyMonacoEditor
  const renderMermaid = props.renderMermaid ?? renderMermaidLazy
  const timers = props.timers ?? realTimers

  const [files, setFiles] = useState<FileEntry[]>([])
  const [active, setActive] = useState<string | null>(null)
  const [stage, setStage] = useState<StageView>('code')
  const [uml, setUml] = useState(props.initialWorkspace.umlMermaid ?? '')
  const [preview, setPreview] = useState<Preview>({ kind: 'empty' })
  const [edit, setEdit] = useState<NameEdit | null>(null)
  const [fileError, setFileError] = useState<string | null>(null)
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null)
  const [ready, setReady] = useState(false)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [input, setInput] = useState('')
  const [running, setRunning] = useState<RunKind | null>(null)
  const [runError, setRunError] = useState<string | null>(null)
  const execution: ExecutionResult | null = useWorkspaceStore(
    (s) => s.workspace?.latestExecution ?? null,
  )

  const containerRef = useRef<HTMLDivElement>(null)
  const editorRef = useRef<CodeEditor | null>(null)
  const syncRef = useRef<EditorSync | null>(null)
  const membersRef = useRef(new Map<string, string>())
  const activeRef = useRef<string | null>(null)
  const umlRef = useRef(uml)
  umlRef.current = uml
  const drawCount = useRef(0)
  const theme = useThemeStore((state) => state.theme)
  const latest = useRef({ props })
  latest.current = { props }

  const showFiles = useCallback(() => {
    setFiles([...membersRef.current].map(([path, language]) => ({ path, language })))
  }, [])

  useEffect(() => {
    editorRef.current?.setTheme(currentScheme())
  }, [theme])

  useEffect(() => {
    const container = containerRef.current
    if (!container) return
    let cancelled = false
    let editor: CodeEditor | null = null
    let sync: EditorSync | null = null
    let unsubscribe: (() => void) | null = null
    const members = membersRef.current

    createEditor(container, { theme: currentScheme(), autocomplete: 'basic' })
      .then((created) => {
        if (cancelled) {
          created.dispose()
          return
        }
        editor = created
        editorRef.current = created
        const { initialWorkspace } = latest.current.props
        const entries = Object.entries(initialWorkspace.files)
        for (const [path, file] of entries) {
          created.openFile(path, file)
          members.set(path, file.language)
        }
        const first = entries[0]?.[0] ?? null
        const start =
          initialWorkspace.activeFilePath && members.has(initialWorkspace.activeFilePath)
            ? initialWorkspace.activeFilePath
            : first
        const startFile = start ? initialWorkspace.files[start] : undefined
        if (start && startFile) created.openFile(start, startFile)
        activeRef.current = start
        setActive(start)
        showFiles()

        sync = new EditorSync({
          timers: latest.current.props.timers,
          source: {
            files: () =>
              Object.fromEntries(
                [...members].map(([path, language]) => [
                  path,
                  { language, content: created.getContent(path) ?? '' },
                ]),
              ),
            activePath: () => activeRef.current,
            cursorLine: () => created.cursorLine(),
            umlMermaid: () => (umlRef.current.trim() === '' ? null : umlRef.current),
          },
          send: (patch, revision) => latest.current.props.controls.syncWorkspace(patch, revision),
        })
        syncRef.current = sync
        unsubscribe = created.onActivity(() => sync?.markChanged())
        latest.current.props.controls.attachEditor(sync)
        setReady(true)
      })
      .catch((err: unknown) => {
        if (!cancelled)
          setLoadError(err instanceof Error ? err.message : 'Could not load the editor')
      })

    return () => {
      cancelled = true
      unsubscribe?.()
      latest.current.props.controls.attachEditor(null)
      sync?.dispose()
      editor?.dispose()
      editorRef.current = null
      syncRef.current = null
      members.clear()
    }
    // The editor is created once for this interview; everything it needs later is read from refs.
  }, [interviewId])

  // ── Files ──────────────────────────────────────────────────────────────────

  const selectFile = useCallback((path: string) => {
    const editor = editorRef.current
    const language = membersRef.current.get(path)
    if (!editor || language === undefined) return
    editor.openFile(path, { language, content: editor.getContent(path) ?? '' })
    activeRef.current = path
    setActive(path)
    setStage('code')
    syncRef.current?.markChanged()
  }, [])

  const commitEdit = useCallback(() => {
    const current = edit
    const editor = editorRef.current
    const sync = syncRef.current
    if (!current || !editor || !sync) return
    const name = current.value.trim()
    if (current.kind === 'rename' && name === current.path) {
      setEdit(null)
      setFileError(null)
      return
    }
    const members = membersRef.current
    const problemWithName = fileNameProblem(name, members.keys())
    if (problemWithName) {
      setFileError(problemWithName)
      return
    }
    const language = languageForPath(name)
    if (current.kind === 'new') {
      members.set(name, language)
      editor.openFile(name, { language, content: newFileContent(name) })
    } else {
      const content = editor.getContent(current.path) ?? ''
      members.set(name, language)
      editor.openFile(name, { language, content })
      members.delete(current.path)
      editor.closeFile(current.path)
      sync.markDeleted(current.path)
    }
    activeRef.current = name
    setActive(name)
    setStage('code')
    showFiles()
    setEdit(null)
    setFileError(null)
    sync.markChanged()
  }, [edit, showFiles])

  const deleteFile = useCallback(
    (path: string) => {
      const editor = editorRef.current
      const sync = syncRef.current
      const members = membersRef.current
      setConfirmDelete(null)
      if (!editor || !sync || !members.has(path)) return
      if (members.size <= 1) {
        setFileError('A workspace needs at least one file.')
        return
      }
      if (activeRef.current === path) {
        const next = [...members.keys()].find((p) => p !== path)
        const language = next ? members.get(next) : undefined
        if (next && language !== undefined) {
          editor.openFile(next, { language, content: editor.getContent(next) ?? '' })
          activeRef.current = next
          setActive(next)
        }
      }
      members.delete(path)
      editor.closeFile(path)
      sync.markDeleted(path)
      showFiles()
      setFileError(null)
    },
    [showFiles],
  )

  const onNameKey = (event: KeyboardEvent<HTMLInputElement>): void => {
    if (event.key === 'Enter') {
      event.preventDefault()
      commitEdit()
    } else if (event.key === 'Escape') {
      setEdit(null)
      setFileError(null)
    }
  }

  // ── UML ────────────────────────────────────────────────────────────────────

  const changeUml = useCallback((text: string) => {
    setUml(text)
    umlRef.current = text
    syncRef.current?.markChanged()
  }, [])

  useEffect(() => {
    if (stage !== 'uml') return
    if (uml.trim() === '') {
      setPreview({ kind: 'empty' })
      return
    }
    let cancelled = false
    setPreview({ kind: 'drawing' })
    const handle = timers.set(() => {
      drawCount.current += 1
      void renderMermaid(`uml-${drawCount.current}`, uml, currentScheme()).then((result) => {
        if (cancelled) return
        setPreview(
          result.ok ? { kind: 'svg', svg: result.svg } : { kind: 'error', message: result.error },
        )
      })
    }, UML_RENDER_DEBOUNCE_MS)
    return () => {
      cancelled = true
      timers.clear(handle)
    }
  }, [stage, uml, timers, renderMermaid, theme])

  // ── Running ────────────────────────────────────────────────────────────────

  const run = useCallback(
    async (kind: 'custom_stdin' | 'sample_tests' | 'concurrency_stress') => {
      const sync = syncRef.current
      if (!sync || running) return
      setRunning(kind)
      setRunError(null)
      try {
        const result = await api.execute(interviewId, {
          runKind: kind,
          language: latest.current.props.config.language,
          // The text as it is now: the editor's own sync may still be waiting for its pause.
          patch: sync.snapshot().patch,
          ...(kind === 'custom_stdin' && input.trim() !== '' ? { customInput: input } : {}),
        })
        useWorkspaceStore.getState().setLatestExecution(result)
      } catch (err) {
        setRunError(describeRunError(err))
      } finally {
        setRunning(null)
      }
    },
    [api, interviewId, input, running],
  )

  const { language, codeExpectation, concurrencyMode, umlExpectation } = config
  const lld = problem?.lld ?? null
  const executes = codeExpectation !== 'interfaces_and_pseudocode'
  const testsRunnable = lld !== null && lld.languages.includes(language) && hasLldTests(language)
  const stressOn = concurrencyMode === 'executable_stress_test' && (lld?.stressCount ?? 0) > 0
  const stressRunnable = stressOn && lld !== null && lld.stressLanguages.includes(language)
  const busy = running !== null || !ready || !canRun
  const facade =
    lld !== null && hasLldTests(language)
      ? lldFacadeFile({ className: lld.className }, language)
      : null

  const testsTitle = !testsRunnable
    ? `Tests are not available for ${language} in this problem`
    : codeExpectation === 'skeleton_and_core'
      ? 'Runs the core tests; stubbed methods outside your core flow are fine'
      : 'Runs every test'
  const stressTitle = !stressRunnable
    ? `Stress runs need Java or Python (this round uses ${language})`
    : 'Calls your class from many threads at once and checks the result'

  return (
    <section className="ide lld-ide" aria-label="Code editor">
      <div className="ide__toolbar">
        <span className="badge">
          <span className="visually-hidden">Language: </span>
          {language}
        </span>
        {facade && (
          <span className="muted lld-ide__hint">
            Tests call <code>{lld?.className}</code> in <code>{facade}</code>
          </span>
        )}
        <span className="ide__spacer" />
        {executes && (
          <>
            <button
              type="button"
              className="button button--small"
              disabled={busy}
              onClick={() => void run('custom_stdin')}
            >
              {running === 'custom_stdin' ? 'Running…' : 'Run'}
            </button>
            {lld !== null && (
              <button
                type="button"
                className="button button--small"
                disabled={busy || !testsRunnable}
                title={testsTitle}
                onClick={() => void run('sample_tests')}
              >
                {running === 'sample_tests' ? 'Running…' : 'Run tests'}
              </button>
            )}
            {stressOn && (
              <button
                type="button"
                className="button button--small button--primary"
                disabled={busy || !stressRunnable}
                title={stressTitle}
                onClick={() => void run('concurrency_stress')}
              >
                {running === 'concurrency_stress' ? 'Stressing…' : 'Stress test'}
              </button>
            )}
          </>
        )}
      </div>

      {loadError && <p role="alert">Could not load the editor: {loadError}</p>}
      {!executes && (
        <p className="notice">
          Code is not run in this round. Write the interfaces and pseudocode for the key flows and
          explain them to the interviewer.
        </p>
      )}
      {concurrencyMode === 'executable_stress_test' && lld !== null && lld.stressCount === 0 && (
        <p className="notice">This problem has no stress scenarios.</p>
      )}

      <PanelGroup direction="vertical" autoSaveId={`ide-layout-lld-${executes ? 'run' : 'static'}`}>
        <Panel defaultSize={executes ? 68 : 100} minSize={30}>
          <div className="lld-ide__main">
            <nav className="lld-files" aria-label="Files">
              <ul role="tablist" aria-orientation="vertical" className="lld-files__list">
                {files.map((file) => (
                  <li key={file.path} className="lld-files__row">
                    {edit?.kind === 'rename' && edit.path === file.path ? (
                      <input
                        className="lld-files__input"
                        value={edit.value}
                        aria-label={`New name for ${file.path}`}
                        autoFocus
                        onChange={(e) => setEdit({ ...edit, value: e.target.value })}
                        onKeyDown={onNameKey}
                        onBlur={() => {
                          setEdit(null)
                          setFileError(null)
                        }}
                      />
                    ) : (
                      <>
                        <button
                          type="button"
                          role="tab"
                          aria-selected={stage === 'code' && active === file.path}
                          className={`lld-files__name${stage === 'code' && active === file.path ? ' lld-files__name--active' : ''}`}
                          onClick={() => selectFile(file.path)}
                        >
                          {file.path}
                        </button>
                        {confirmDelete === file.path ? (
                          <span className="lld-files__confirm">
                            <button
                              type="button"
                              className="link-button"
                              onClick={() => deleteFile(file.path)}
                            >
                              Delete {file.path}
                            </button>
                            <button
                              type="button"
                              className="link-button"
                              onClick={() => setConfirmDelete(null)}
                            >
                              Keep
                            </button>
                          </span>
                        ) : (
                          <span className="lld-files__actions">
                            <button
                              type="button"
                              className="link-button"
                              aria-label={`Rename ${file.path}`}
                              disabled={!ready}
                              onClick={() => {
                                setFileError(null)
                                setEdit({ kind: 'rename', path: file.path, value: file.path })
                              }}
                            >
                              ✎
                            </button>
                            <button
                              type="button"
                              className="link-button"
                              aria-label={`Remove ${file.path}`}
                              disabled={!ready}
                              onClick={() => setConfirmDelete(file.path)}
                            >
                              ×
                            </button>
                          </span>
                        )}
                      </>
                    )}
                  </li>
                ))}
                {edit?.kind === 'new' && (
                  <li className="lld-files__row">
                    <input
                      className="lld-files__input"
                      value={edit.value}
                      placeholder="File name"
                      aria-label="New file name"
                      autoFocus
                      onChange={(e) => setEdit({ ...edit, value: e.target.value })}
                      onKeyDown={onNameKey}
                      onBlur={() => {
                        setEdit(null)
                        setFileError(null)
                      }}
                    />
                  </li>
                )}
              </ul>
              <button
                type="button"
                className="button button--small"
                disabled={!ready}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  setFileError(null)
                  setEdit({ kind: 'new', path: '', value: '' })
                }}
              >
                New file
              </button>
              {fileError && (
                <p role="alert" className="lld-files__error">
                  {fileError}
                </p>
              )}
              {umlExpectation !== 'code_only' && (
                <button
                  type="button"
                  role="tab"
                  aria-selected={stage === 'uml'}
                  className={`lld-files__name lld-files__uml${stage === 'uml' ? ' lld-files__name--active' : ''}`}
                  onClick={() => {
                    setStage('uml')
                    syncRef.current?.markChanged()
                  }}
                >
                  UML diagram
                </button>
              )}
            </nav>

            <div className="lld-ide__stage">
              <div
                className="ide__editor"
                ref={containerRef}
                role="region"
                aria-label="Code"
                hidden={stage !== 'code'}
              />
              {stage === 'uml' && (
                <div className="uml" role="region" aria-label="UML diagram">
                  <div className="uml__source">
                    <div className="uml__bar">
                      <span className="muted">
                        {umlExpectation === 'required_before_code'
                          ? 'Draw the class diagram before you write code.'
                          : 'Mermaid text: a class or sequence diagram.'}
                      </span>
                      <button
                        type="button"
                        className="link-button"
                        onClick={() => changeUml(CLASS_DIAGRAM_TEMPLATE)}
                        disabled={uml.trim() !== ''}
                      >
                        Class template
                      </button>
                      <button
                        type="button"
                        className="link-button"
                        onClick={() => changeUml(SEQUENCE_DIAGRAM_TEMPLATE)}
                        disabled={uml.trim() !== ''}
                      >
                        Sequence template
                      </button>
                    </div>
                    <textarea
                      value={uml}
                      onChange={(e) => changeUml(e.target.value)}
                      spellCheck={false}
                      aria-label="Mermaid diagram"
                    />
                  </div>
                  <div
                    className="uml__preview"
                    role="region"
                    aria-label="Diagram preview"
                    aria-live="polite"
                  >
                    {preview.kind === 'empty' && (
                      <p className="muted">The drawing appears here as you type.</p>
                    )}
                    {preview.kind === 'drawing' && <p className="muted">Drawing…</p>}
                    {preview.kind === 'error' && (
                      <p role="alert" className="uml__error">
                        {preview.message}
                      </p>
                    )}
                    {preview.kind === 'svg' && (
                      <img alt="Rendered diagram" src={svgDataUrl(preview.svg)} />
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>
        </Panel>
        {executes && (
          <>
            <PanelResizeHandle className="resize-handle resize-handle--horizontal" />
            <Panel defaultSize={32} minSize={12}>
              <ConsolePanel
                execution={execution}
                running={running !== null}
                runError={runError}
                input={input}
                onInputChange={setInput}
                hasTests={lld !== null}
                inputHint="Text sent to your program on standard input."
              />
            </Panel>
          </>
        )}
      </PanelGroup>
    </section>
  )
}
