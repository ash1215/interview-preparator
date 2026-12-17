// The low-level design round's workspace: the problem on the left, files, diagram and console on
// the right.
import { useEffect, useState } from 'react'
import { Panel, PanelGroup, PanelResizeHandle } from 'react-resizable-panels'
import { LldRoundConfigSchema, type InterviewDto, type WorkspaceState } from '@ip/shared'
import type { InterviewSessionControls } from '../hooks/useInterviewSession'
import { useProblemView } from '../hooks/useProblemView'
import { api as defaultApi, type Api } from '../services/api'
import { useSessionStore } from '../stores/sessionStore'
import { useWorkspaceStore } from '../stores/workspaceStore'
import type { IdeDeps } from './DsaWorkspace'
import { LldIdePanel } from './LldIdePanel'
import { ProblemPanel } from './ProblemPanel'

export interface LldWorkspaceProps {
  interview: InterviewDto
  controls: Pick<InterviewSessionControls, 'syncWorkspace' | 'attachEditor'>
  api?: Pick<Api, 'getProblem' | 'execute'>
  ide?: IdeDeps
}

export function LldWorkspace({ interview, controls, api = defaultApi, ide }: LldWorkspaceProps) {
  const view = useProblemView(interview, api.getProblem)
  const workspace = useWorkspaceStore((s) => s.workspace)
  const status = useSessionStore((s) => s.status)
  // The editor starts from the first workspace the server sends and is not moved after that.
  const [initial, setInitial] = useState<WorkspaceState | null>(null)
  useEffect(() => {
    if (workspace && !initial) setInitial(workspace)
  }, [workspace, initial])

  const parsed = LldRoundConfigSchema.safeParse(interview.config)
  const config = parsed.success ? parsed.data : LldRoundConfigSchema.parse({})
  const problem = view.kind === 'problem' ? view.problem : null
  const settled = view.kind !== 'loading'

  return (
    <PanelGroup direction="horizontal" autoSaveId="lld-workspace-layout">
      <Panel defaultSize={32} minSize={18}>
        <ProblemPanel view={view} />
      </Panel>
      <PanelResizeHandle className="resize-handle" />
      <Panel defaultSize={68} minSize={30}>
        {initial && settled ? (
          <LldIdePanel
            interviewId={interview.id}
            problem={problem}
            config={config}
            initialWorkspace={initial}
            controls={controls}
            api={api}
            canRun={status === 'active'}
            createEditor={ide?.createEditor}
            timers={ide?.timers}
            renderMermaid={ide?.renderMermaid}
          />
        ) : (
          <p className="muted ide__waiting">Connecting to the interview…</p>
        )}
      </Panel>
    </PanelGroup>
  )
}
