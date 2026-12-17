// The system-design round's workspace: the prompt on the left, the whiteboard and notes on the right.
import { useEffect, useState } from 'react'
import { Panel, PanelGroup, PanelResizeHandle } from 'react-resizable-panels'
import type { InterviewDto, WorkspaceState } from '@ip/shared'
import type { InterviewSessionControls } from '../hooks/useInterviewSession'
import { useProblemView } from '../hooks/useProblemView'
import { api as defaultApi, type Api } from '../services/api'
import type { TimerApi } from '../services/interviewSocket'
import { useWorkspaceStore } from '../stores/workspaceStore'
import type { BoardFactory } from '../whiteboard/types'
import { createExcalidrawBoard } from '../whiteboard/excalidrawBoard'
import { HldBoardPanel } from './HldBoardPanel'
import { ProblemPanel } from './ProblemPanel'

/** Replaceable in tests: the whiteboard and its timers. */
export interface BoardDeps {
  createBoard?: BoardFactory
  timers?: TimerApi
}

export interface HldWorkspaceProps {
  interview: InterviewDto
  controls: Pick<InterviewSessionControls, 'syncWorkspace' | 'attachEditor'>
  api?: Pick<Api, 'getProblem'>
  board?: BoardDeps
}

export function HldWorkspace({ interview, controls, api = defaultApi, board }: HldWorkspaceProps) {
  const view = useProblemView(interview, api.getProblem)
  const workspace = useWorkspaceStore((s) => s.workspace)
  // The board starts from the first workspace the server sends and is not moved after that.
  const [initial, setInitial] = useState<WorkspaceState | null>(null)
  useEffect(() => {
    if (workspace && !initial) setInitial(workspace)
  }, [workspace, initial])

  return (
    <PanelGroup direction="horizontal" autoSaveId="hld-workspace-layout">
      <Panel defaultSize={28} minSize={16}>
        <ProblemPanel view={view} />
      </Panel>
      <PanelResizeHandle className="resize-handle" />
      <Panel defaultSize={72} minSize={30}>
        {initial ? (
          <HldBoardPanel
            interviewId={interview.id}
            initialWorkspace={initial}
            controls={controls}
            createBoard={board?.createBoard ?? createExcalidrawBoard}
            timers={board?.timers}
          />
        ) : (
          <p className="muted ide__waiting">Connecting to the interview…</p>
        )}
      </Panel>
    </PanelGroup>
  )
}
