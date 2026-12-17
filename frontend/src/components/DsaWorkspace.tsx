// The DSA round's workspace: the problem on the left, the editor and console beside it.
import { useEffect, useState } from 'react'
import { Panel, PanelGroup, PanelResizeHandle } from 'react-resizable-panels'
import { DsaRoundConfigSchema, type InterviewDto, type WorkspaceState } from '@ip/shared'
import type { MermaidRenderer } from '../editor/mermaid'
import type { CodeEditorFactory } from '../editor/types'
import type { InterviewSessionControls } from '../hooks/useInterviewSession'
import { useProblemView } from '../hooks/useProblemView'
import { api as defaultApi, type Api } from '../services/api'
import type { TimerApi } from '../services/interviewSocket'
import { useSessionStore } from '../stores/sessionStore'
import { useWorkspaceStore } from '../stores/workspaceStore'
import { MonacoIdePanel } from './MonacoIdePanel'
import { ProblemPanel } from './ProblemPanel'

/** What a test can replace: the editor (Monaco cannot run in jsdom) and the timers. */
export interface IdeDeps {
  createEditor?: CodeEditorFactory
  timers?: TimerApi
  /** Draws the UML tab of a design round; the real one loads Mermaid on first use. */
  renderMermaid?: MermaidRenderer
}

export interface DsaWorkspaceProps {
  interview: InterviewDto
  controls: Pick<InterviewSessionControls, 'syncWorkspace' | 'attachEditor'>
  api?: Pick<Api, 'getProblem' | 'execute'>
  ide?: IdeDeps
}

export function DsaWorkspace({ interview, controls, api = defaultApi, ide }: DsaWorkspaceProps) {
  const view = useProblemView(interview, api.getProblem)
  const workspace = useWorkspaceStore((s) => s.workspace)
  const status = useSessionStore((s) => s.status)
  // The editor starts from the first workspace the server sends and is not moved after that.
  const [initial, setInitial] = useState<WorkspaceState | null>(null)
  useEffect(() => {
    if (workspace && !initial) setInitial(workspace)
  }, [workspace, initial])

  const interviewId = interview.id

  const parsed = DsaRoundConfigSchema.safeParse(interview.config)
  const config = parsed.success ? parsed.data : DsaRoundConfigSchema.parse({})
  const problem = view.kind === 'problem' ? view.problem : null
  const settled = view.kind !== 'loading'

  return (
    <PanelGroup direction="horizontal" autoSaveId="dsa-workspace-layout">
      <Panel defaultSize={36} minSize={20}>
        <ProblemPanel view={view} />
      </Panel>
      <PanelResizeHandle className="resize-handle" />
      <Panel defaultSize={64} minSize={30}>
        {initial && settled ? (
          <MonacoIdePanel
            interviewId={interviewId}
            problem={problem}
            config={config}
            initialWorkspace={initial}
            controls={controls}
            api={api}
            canRun={status === 'active'}
            createEditor={ide?.createEditor}
            timers={ide?.timers}
          />
        ) : (
          <p className="muted ide__waiting">Connecting to the interview…</p>
        )}
      </Panel>
    </PanelGroup>
  )
}
