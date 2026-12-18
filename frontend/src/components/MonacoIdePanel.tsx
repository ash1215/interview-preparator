// The code editor with its toolbar and console (PLAN P6.10-P6.12).
//
// The editor is uncontrolled: Monaco holds the text and React never sees a keystroke. The text
// leaves the editor in three ways, all through `EditorSync.snapshot()`, which reads it at that
// moment: the debounced `workspace.sync`, the patch that goes with a chat message and with the
// server's flush request, and the patch that goes with a run. None can lag a keystroke behind.
import { useCallback, useEffect, useRef, useState } from 'react'
import { PanelGroup, Panel, PanelResizeHandle } from 'react-resizable-panels'
import {
  SUPPORTED_LANGUAGES,
  SupportedLanguageSchema,
  type DsaRoundConfig,
  type ProblemDto,
  type RunKind,
  type SupportedLanguage,
  type WorkspaceState,
} from '@ip/shared'
import { EditorSync } from '../editor/editorSync'
import { languageLabel, startFilesFor } from '../editor/files'
import {
  AUTOCOMPLETE_LEVELS,
  type AutocompleteLevel,
  type CodeEditor,
  type CodeEditorFactory,
} from '../editor/types'
import type { InterviewSessionControls } from '../hooks/useInterviewSession'
import type { Api } from '../services/api'
import { ApiError } from '../services/api'
import type { TimerApi } from '../services/interviewSocket'
import { currentScheme, useThemeStore } from '../stores/themeStore'
import { useWorkspaceStore } from '../stores/workspaceStore'
import { ConsolePanel } from './ConsolePanel'

/** Loads Monaco the first time an editor is needed. */
export const createLazyMonacoEditor: CodeEditorFactory = async (container, options) => {
  const { createMonacoEditor } = await import('../editor/monacoEditor')
  return createMonacoEditor(container, options)
}

const AUTOCOMPLETE_KEY = 'ip.editor.autocomplete'

function readAutocomplete(): AutocompleteLevel {
  try {
    const stored = window.localStorage.getItem(AUTOCOMPLETE_KEY)
    return AUTOCOMPLETE_LEVELS.find((level) => level === stored) ?? 'basic'
  } catch {
    return 'basic'
  }
}

const AUTOCOMPLETE_LABELS: Record<AutocompleteLevel, string> = {
  off: 'Off',
  basic: 'Basic',
  full: 'Full',
}

export interface MonacoIdePanelProps {
  interviewId: string
  problem: ProblemDto | null
  config: Pick<DsaRoundConfig, 'language' | 'executionMode'>
  /** Where the editor starts. Later changes to the store do not move the editor. */
  initialWorkspace: WorkspaceState
  controls: Pick<InterviewSessionControls, 'syncWorkspace' | 'attachEditor'>
  api: Pick<Api, 'execute'>
  /** `false` while the interview is paused or over: the code can be read but not run. */
  canRun: boolean
  createEditor?: CodeEditorFactory
  timers?: TimerApi
}

interface FileRef {
  path: string
  language: string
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

export function MonacoIdePanel(props: MonacoIdePanelProps) {
  const { interviewId, problem, config, api, canRun } = props
  const createEditor = props.createEditor ?? createLazyMonacoEditor

  const initialActive = props.initialWorkspace.activeFilePath
  const initialFile = initialActive ? props.initialWorkspace.files[initialActive] : undefined
  const parsedLanguage = SupportedLanguageSchema.safeParse(initialFile?.language)
  const [language, setLanguage] = useState<SupportedLanguage>(
    parsedLanguage.success ? parsedLanguage.data : config.language,
  )
  const [autocomplete, setAutocomplete] = useState<AutocompleteLevel>(readAutocomplete)
  const [ready, setReady] = useState(false)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [input, setInput] = useState(problem?.tests?.sampleInput ?? '')
  const [running, setRunning] = useState<RunKind | null>(null)
  const [runError, setRunError] = useState<string | null>(null)
  const execution = useWorkspaceStore((s) => s.workspace?.latestExecution ?? null)

  const containerRef = useRef<HTMLDivElement>(null)
  const editorRef = useRef<CodeEditor | null>(null)
  const syncRef = useRef<EditorSync | null>(null)
  /** Files that belong to the workspace right now: path -> language. */
  const membersRef = useRef(new Map<string, string>())
  /** Files of each language the candidate has opened, kept so switching back restores the code. */
  const visitedRef = useRef(new Map<SupportedLanguage, FileRef[]>())
  const activePathRef = useRef<string | null>(null)
  const autocompleteRef = useRef(autocomplete)
  const theme = useThemeStore((state) => state.theme)
  autocompleteRef.current = autocomplete
  const latest = useRef({ props, language })
  latest.current = { props, language }

  // A new theme repaints the open editor; the editor reads the palette from the page's tokens.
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
    const visited = visitedRef.current

    createEditor(container, { theme: currentScheme(), autocomplete: autocompleteRef.current })
      .then((created) => {
        if (cancelled) {
          created.dispose()
          return
        }
        editor = created
        editorRef.current = created
        const { initialWorkspace, config: cfg } = latest.current.props
        const entries = Object.entries(initialWorkspace.files)
        const start =
          entries.length > 0
            ? entries.map(([path, file]) => ({ path, file }))
            : startFilesFor(latest.current.props.problem, cfg.language)
        for (const { path, file } of start) {
          created.openFile(path, file)
          members.set(path, file.language)
        }
        const active =
          initialWorkspace.activeFilePath && members.has(initialWorkspace.activeFilePath)
            ? initialWorkspace.activeFilePath
            : (start[0]?.path ?? null)
        const activeFile = start.find((f) => f.path === active)
        if (activeFile) created.openFile(activeFile.path, activeFile.file)
        activePathRef.current = active
        visited.set(
          latest.current.language,
          [...members].map(([path, lang]) => ({ path, language: lang })),
        )

        sync = new EditorSync({
          timers: latest.current.props.timers,
          source: {
            files: () =>
              Object.fromEntries(
                [...members].map(([path, lang]) => [
                  path,
                  { language: lang, content: created.getContent(path) ?? '' },
                ]),
              ),
            activePath: () => activePathRef.current,
            cursorLine: () => created.cursorLine(),
          },
          send: (patch, revision) => latest.current.props.controls.syncWorkspace(patch, revision),
        })
        syncRef.current = sync
        // Only now: opening the starter files is not a change the candidate made.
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
      visited.clear()
    }
    // The editor is created once for this interview; everything it needs later is read from refs.
  }, [interviewId])

  const changeLanguage = useCallback((next: SupportedLanguage) => {
    const editor = editorRef.current
    const sync = syncRef.current
    const { props: p, language: current } = latest.current
    if (!editor || !sync || next === current) return
    const members = membersRef.current
    const visited = visitedRef.current

    // The files of the language being left stay in the editor but leave the workspace.
    for (const file of visited.get(current) ?? []) {
      members.delete(file.path)
      sync.markDeleted(file.path)
    }
    const known = visited.get(next)
    const targets: { path: string; file: { language: string; content: string } }[] = known
      ? known.map((f) => ({
          path: f.path,
          file: { language: f.language, content: editor.getContent(f.path) ?? '' },
        }))
      : startFilesFor(p.problem, next)
    visited.set(
      next,
      targets.map((t) => ({ path: t.path, language: t.file.language })),
    )
    for (const target of targets) {
      members.set(target.path, target.file.language)
      sync.unmarkDeleted(target.path)
    }
    // Open the first file last so it is the one shown.
    for (const target of [...targets].reverse()) editor.openFile(target.path, target.file)
    activePathRef.current = targets[0]?.path ?? null
    setLanguage(next)
    sync.markChanged()
  }, [])

  const changeAutocomplete = useCallback((level: AutocompleteLevel) => {
    setAutocomplete(level)
    editorRef.current?.setAutocomplete(level)
    try {
      window.localStorage.setItem(AUTOCOMPLETE_KEY, level)
    } catch {
      // Not remembered; the setting still applies to this session.
    }
  }, [])

  const run = useCallback(
    async (kind: 'custom_stdin' | 'sample_tests' | 'hidden_tests') => {
      const sync = syncRef.current
      if (!sync || running) return
      setRunning(kind)
      setRunError(null)
      try {
        const result = await api.execute(interviewId, {
          runKind: kind,
          language: latest.current.language,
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

  const mode = config.executionMode
  const tests = problem?.tests ?? null
  const testsRunnable = tests !== null && tests.languages.includes(language)
  const showTests = mode === 'runnable_with_tests' && tests !== null
  const busy = running !== null || !ready || !canRun

  return (
    <section className="ide" aria-label="Code editor">
      <div className="ide__toolbar">
        <label>
          <span className="muted">Language </span>
          <select
            value={language}
            onChange={(e) => changeLanguage(e.target.value as SupportedLanguage)}
            disabled={!ready}
            aria-label="Language"
          >
            {SUPPORTED_LANGUAGES.map((l) => (
              <option key={l} value={l}>
                {languageLabel(l)}
              </option>
            ))}
          </select>
        </label>
        <label>
          <span className="muted">Autocomplete </span>
          <select
            value={autocomplete}
            onChange={(e) => changeAutocomplete(e.target.value as AutocompleteLevel)}
            aria-label="Autocomplete"
          >
            {AUTOCOMPLETE_LEVELS.map((level) => (
              <option key={level} value={level}>
                {AUTOCOMPLETE_LABELS[level]}
              </option>
            ))}
          </select>
        </label>
        <span className="ide__spacer" />
        {mode !== 'dry_run_no_exec' && (
          <>
            <button
              type="button"
              className="button button--small"
              disabled={busy}
              onClick={() => void run('custom_stdin')}
            >
              {running === 'custom_stdin' ? 'Running…' : 'Run'}
            </button>
            {showTests && (
              <>
                <button
                  type="button"
                  className="button button--small"
                  disabled={busy || !testsRunnable}
                  title={
                    testsRunnable
                      ? undefined
                      : `Tests are not available for ${languageLabel(language)}`
                  }
                  onClick={() => void run('sample_tests')}
                >
                  {running === 'sample_tests' ? 'Running…' : 'Run tests'}
                </button>
                {tests.hasHiddenTests && (
                  <button
                    type="button"
                    className="button button--small button--primary"
                    disabled={busy || !testsRunnable}
                    title={
                      testsRunnable
                        ? 'Run the sample and hidden tests'
                        : `Tests are not available for ${languageLabel(language)}`
                    }
                    onClick={() => void run('hidden_tests')}
                  >
                    {running === 'hidden_tests' ? 'Submitting…' : 'Submit'}
                  </button>
                )}
              </>
            )}
          </>
        )}
      </div>

      {loadError && <p role="alert">Could not load the editor: {loadError}</p>}
      {mode === 'dry_run_no_exec' && (
        <p className="notice">
          Running code is turned off in this round. Trace your solution by hand on an example and
          explain it to the interviewer.
        </p>
      )}

      <PanelGroup direction="vertical" autoSaveId={`ide-layout-${mode}`}>
        <Panel defaultSize={mode === 'dry_run_no_exec' ? 100 : 68} minSize={30}>
          <div className="ide__editor" ref={containerRef} role="region" aria-label="Code" />
        </Panel>
        {mode !== 'dry_run_no_exec' && (
          <>
            <PanelResizeHandle className="resize-handle resize-handle--horizontal" />
            <Panel defaultSize={32} minSize={12}>
              <ConsolePanel
                execution={execution}
                running={running !== null}
                runError={runError}
                input={input}
                onInputChange={setInput}
                hasTests={showTests}
                inputHint={
                  tests
                    ? `Arguments as a JSON array: [${tests.params.map((p) => p.name).join(', ')}]. Leave empty for the first sample.`
                    : 'Text sent to your program on standard input.'
                }
              />
            </Panel>
          </>
        )}
      </PanelGroup>
    </section>
  )
}
