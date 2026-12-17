// The DSA round's workspace: the problem on the left, the editor and console beside it.
import { useEffect, useState } from 'react'
import { Panel, PanelGroup, PanelResizeHandle } from 'react-resizable-panels'
import { DsaRoundConfigSchema, type InterviewDto, type WorkspaceState } from '@ip/shared'
import type { CodeEditorFactory } from '../editor/types'
import type { InterviewSessionControls } from '../hooks/useInterviewSession'
import { api as defaultApi, type Api } from '../services/api'
import type { TimerApi } from '../services/interviewSocket'
import { useSessionStore } from '../stores/sessionStore'
import { useWorkspaceStore } from '../stores/workspaceStore'
import { MonacoIdePanel } from './MonacoIdePanel'
import { ProblemPanel, type ProblemView } from './ProblemPanel'

/** What a test can replace: the editor (Monaco cannot run in jsdom) and the timers. */
export interface IdeDeps {
  createEditor?: CodeEditorFactory
  timers?: TimerApi
}

export interface DsaWorkspaceProps {
  interview: InterviewDto
  controls: Pick<InterviewSessionControls, 'syncWorkspace' | 'attachEditor'>
  api?: Pick<Api, 'getProblem' | 'execute'>
  ide?: IdeDeps
}

export function DsaWorkspace({ interview, controls, api = defaultApi, ide }: DsaWorkspaceProps) {
  const [view, setView] = useState<ProblemView>({ kind: 'loading' })
  const workspace = useWorkspaceStore((s) => s.workspace)
  const status = useSessionStore((s) => s.status)
  // The editor starts from the first workspace the server sends and is not moved after that.
  const [initial, setInitial] = useState<WorkspaceState | null>(null)
  useEffect(() => {
    if (workspace && !initial) setInitial(workspace)
  }, [workspace, initial])

  const [problemId, customPrompt] = [interview.problemId, interview.customPrompt]
  const interviewId = interview.id
  const getProblem = api.getProblem
  useEffect(() => {
    let cancelled = false
    setView({ kind: 'loading' })
    getProblem(interviewId)
      .then((problem) => {
        if (cancelled) return
        if (problem) setView({ kind: 'problem', problem })
        else if (customPrompt) setView({ kind: 'custom', markdown: customPrompt })
        else setView({ kind: 'none' })
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setView({ kind: 'error', message: err instanceof Error ? err.message : 'unknown error' })
        }
      })
    return () => {
      cancelled = true
    }
  }, [getProblem, interviewId, problemId, customPrompt])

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
