import { useEffect, useMemo, useState } from 'react'
import type { ExecutionResult, ReplaySnapshotDto } from '@ip/shared'

const MAX_STREAM_CHARS = 2_000

function clip(text: string): string {
  return text.length <= MAX_STREAM_CHARS ? text : `${text.slice(0, MAX_STREAM_CHARS)}\n…`
}

function ExecutionSummary({ execution }: { execution: ExecutionResult }) {
  const tests = execution.testResults ?? []
  const passed = tests.filter((t) => t.passed).length
  const failing = tests.filter((t) => !t.passed)
  return (
    <section className="replay-run" aria-label="Latest run">
      <h4>
        Latest run: <span data-testid="run-verdict">{execution.verdict}</span>
        <span className="muted">
          {' '}
          · {execution.runKind.replace(/_/g, ' ')} · {execution.language}
          {tests.length > 0 ? ` · ${passed}/${tests.length} tests passed` : ''}
        </span>
      </h4>
      {failing.slice(0, 5).map((t) => (
        <p key={t.name} className="replay-run__fail">
          {t.name}
          {t.hidden
            ? ' (hidden case)'
            : `${t.expected !== undefined ? `: expected ${t.expected}` : ''}${t.actual !== undefined ? `, got ${t.actual}` : ''}`}
        </p>
      ))}
      {execution.compileOutput && <pre className="code-block">{clip(execution.compileOutput)}</pre>}
      {execution.stdout && <pre className="code-block">{clip(execution.stdout)}</pre>}
      {execution.stderr && (
        <pre className="code-block code-block--error">{clip(execution.stderr)}</pre>
      )}
    </section>
  )
}

const NOTE_LABELS: Record<string, string> = {
  requirements: 'Requirements',
  estimation: 'Estimation',
  api: 'API',
  'data-model': 'Data model',
}

/** Where the picture of the board, as the interviewer saw it, is served. */
export function whiteboardImageUrl(interviewId: string, snapshotId: string): string {
  return `/api/v1/interviews/${encodeURIComponent(interviewId)}/snapshots/${encodeURIComponent(snapshotId)}/whiteboard.png`
}

function DesignSummary({
  snapshot,
  interviewId,
}: {
  snapshot: ReplaySnapshotDto
  interviewId?: string
}) {
  const { whiteboardTopologyText, notes } = snapshot.state
  const noteTabs = Object.entries(notes).filter(([, text]) => text.trim() !== '')
  const [imageFailed, setImageFailed] = useState(false)
  useEffect(() => setImageFailed(false), [snapshot.id])
  const showImage = snapshot.whiteboardImage && interviewId !== undefined && !imageFailed
  if (!showImage && !whiteboardTopologyText && noteTabs.length === 0) return null
  return (
    <section className="replay-design" aria-label="Design workspace">
      {showImage && (
        <figure className="replay-board">
          <img
            src={whiteboardImageUrl(interviewId, snapshot.id)}
            alt="The whiteboard at this point of the interview"
            onError={() => setImageFailed(true)}
          />
        </figure>
      )}
      {whiteboardTopologyText && (
        <details open={!showImage}>
          <summary>What the interviewer read from the board</summary>
          <pre className="code-block">{whiteboardTopologyText}</pre>
        </details>
      )}
      {noteTabs.map(([name, text]) => (
        <details key={name}>
          <summary>{NOTE_LABELS[name] ?? name} notes</summary>
          <pre className="code-block">{text}</pre>
        </details>
      ))}
    </section>
  )
}

/** A stored workspace state, read-only: its files with line numbers, and the run that went with it. */
export function WorkspaceViewer({
  snapshot,
  changed,
  focus,
  interviewId,
}: {
  snapshot: ReplaySnapshotDto
  /** Needed to fetch the picture of the whiteboard. */
  interviewId?: string
  /** Paths that differ from the state before this one. */
  changed?: ReadonlySet<string>
  /** A file and line to show, for evidence taken from the code. */
  focus?: { filePath?: string; line?: number }
}) {
  const { files, activeFilePath, latestExecution, umlMermaid } = snapshot.state
  const hasDesign =
    snapshot.whiteboardImage ||
    Boolean(snapshot.state.whiteboardTopologyText) ||
    Object.values(snapshot.state.notes).some((text) => text.trim() !== '')
  const paths = useMemo(() => Object.keys(files).sort(), [files])
  const [selected, setSelected] = useState<string | null>(null)

  // Follow the focus, then the user's own choice, then the file the candidate had open.
  useEffect(() => {
    if (focus?.filePath && focus.filePath in files) setSelected(focus.filePath)
  }, [focus?.filePath, focus?.line, snapshot.id, files])

  const current =
    (selected && selected in files ? selected : null) ??
    (activeFilePath && activeFilePath in files ? activeFilePath : null) ??
    paths[0] ??
    null
  const file = current ? files[current] : undefined
  const lines = file ? file.content.replace(/\r\n?/g, '\n').split('\n') : []
  if (lines.length > 0 && lines[lines.length - 1] === '') lines.pop()
  const focusLine = focus?.filePath === current ? focus.line : undefined

  return (
    <div className="workspace-viewer">
      <DesignSummary snapshot={snapshot} interviewId={interviewId} />
      {paths.length === 0 ? (
        !hasDesign && <p className="muted">No files in this state.</p>
      ) : (
        <>
          <div className="workspace-viewer__tabs" role="tablist" aria-label="Files">
            {paths.map((path) => (
              <button
                key={path}
                type="button"
                role="tab"
                aria-selected={path === current}
                className={`tab${path === current ? ' tab--active' : ''}`}
                onClick={() => setSelected(path)}
              >
                {path}
                {changed?.has(path) && <span className="tab__changed"> · changed</span>}
              </button>
            ))}
          </div>
          <pre
            className="code-view"
            role="group"
            tabIndex={0}
            aria-label={current ? `Code of ${current}` : 'Code'}
          >
            {lines.map((line, i) => (
              <span
                key={i}
                className={`code-view__line${focusLine === i + 1 ? ' code-view__line--focus' : ''}`}
                data-focus={focusLine === i + 1 ? 'true' : undefined}
              >
                <span className="code-view__no">{i + 1}</span>
                {line}
                {'\n'}
              </span>
            ))}
          </pre>
        </>
      )}
      {umlMermaid && (
        <details>
          <summary>Class diagram (Mermaid source)</summary>
          <pre className="code-block">{umlMermaid}</pre>
        </details>
      )}
      {latestExecution && <ExecutionSummary execution={latestExecution} />}
    </div>
  )
}
