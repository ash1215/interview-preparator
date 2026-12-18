import { useEffect } from 'react'
import { Panel, PanelGroup, PanelResizeHandle } from 'react-resizable-panels'
import { InterviewChatPanel } from '../components/InterviewChatPanel'
import { Link } from '../components/Link'
import { DsaWorkspace, type IdeDeps } from '../components/DsaWorkspace'
import { HldWorkspace, type BoardDeps } from '../components/HldWorkspace'
import { LldWorkspace } from '../components/LldWorkspace'
import { ThemePicker } from '../components/ThemePicker'
import { WorkspacePlaceholder } from '../components/WorkspacePlaceholder'
import { roundLabel } from '../lib/format'
import { useInterviewSession, type SessionDeps } from '../hooks/useInterviewSession'
import { navigate, reportPath } from '../router'
import { useSessionStore } from '../stores/sessionStore'

function TopBar() {
  const interview = useSessionStore((s) => s.interview)
  return (
    <header className="topbar">
      <Link to="/" className="topbar__back">
        ← All interviews
      </Link>
      {interview && (
        <span className="topbar__title">
          {roundLabel(interview.roundType)}
          <span className="muted">
            {' '}
            · {interview.aiProviderId}
            {interview.aiModel ? ` · ${interview.aiModel}` : ''}
          </span>
        </span>
      )}
      <ThemePicker />
    </header>
  )
}

export function InterviewPage({
  interviewId,
  deps,
  ide,
  board,
}: {
  interviewId: string
  deps?: SessionDeps
  /** Replaceable in tests: the code editor and its timers. */
  ide?: IdeDeps
  /** Replaceable in tests: the whiteboard of a design round. */
  board?: BoardDeps
}) {
  const session = useInterviewSession(interviewId, deps)
  const interview = useSessionStore((s) => s.interview)
  const status = useSessionStore((s) => s.status)

  // Once the interview is over (ended here, in another tab, or by the clock) the report is the
  // place to be, whether the scorecard is still being written or is done.
  const over = status === 'evaluating' || status === 'completed' || status === 'abandoned'
  useEffect(() => {
    if (over && session.load === 'ready') navigate(reportPath(interviewId))
  }, [over, session.load, interviewId])

  if (session.load === 'loading') {
    return (
      <main className="page">
        <p className="muted">Loading interview…</p>
      </main>
    )
  }
  if (session.load === 'not_found') {
    return (
      <main className="page">
        <p role="alert">That interview does not exist. It may have been deleted.</p>
        <Link to="/">Back to all interviews</Link>
      </main>
    )
  }
  if (session.load === 'error') {
    return (
      <main className="page">
        <p role="alert">Could not open the interview: {session.loadError}</p>
        <Link to="/">Back to all interviews</Link>
      </main>
    )
  }

  const isDsa = interview?.roundType === 'dsa'
  const isLld = interview?.roundType === 'lld'
  const isHld = interview?.roundType === 'hld'
  const hasEditor = isDsa || isLld || isHld

  return (
    <main className="interview">
      <h1 className="visually-hidden">
        {interview ? `${roundLabel(interview.roundType)} interview` : 'Interview'}
      </h1>
      <TopBar />
      <PanelGroup
        direction="horizontal"
        className="interview__panels"
        autoSaveId={
          isDsa
            ? 'interview-layout-dsa'
            : isLld
              ? 'interview-layout-lld'
              : isHld
                ? 'interview-layout-hld'
                : 'interview-layout'
        }
      >
        <Panel defaultSize={hasEditor ? 68 : 55} minSize={25}>
          {isDsa && interview ? (
            <DsaWorkspace
              key={interviewId}
              interview={interview}
              controls={session}
              api={deps?.api}
              ide={ide}
            />
          ) : isLld && interview ? (
            <LldWorkspace
              key={interviewId}
              interview={interview}
              controls={session}
              api={deps?.api}
              ide={ide}
            />
          ) : isHld && interview ? (
            <HldWorkspace
              key={interviewId}
              interview={interview}
              controls={session}
              api={deps?.api}
              board={board}
            />
          ) : (
            <WorkspacePlaceholder />
          )}
        </Panel>
        <PanelResizeHandle className="resize-handle" />
        <Panel defaultSize={hasEditor ? 32 : 45} minSize={20}>
          <InterviewChatPanel controls={session} />
        </Panel>
      </PanelGroup>
    </main>
  )
}
