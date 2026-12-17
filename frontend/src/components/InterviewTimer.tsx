import { useEffect, useState } from 'react'
import { formatClock } from '../lib/format'
import { elapsedAt, isClockRunning, useSessionStore } from '../stores/sessionStore'

/** Time left in the round. It counts down locally between the server's 10-second ticks. */
export function InterviewTimer() {
  const interview = useSessionStore((s) => s.interview)
  const clock = useSessionStore((s) => s.clock)
  const status = useSessionStore((s) => s.status)
  const connection = useSessionStore((s) => s.connection)
  const running = isClockRunning({ status, connection })

  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!running) return
    setNow(Date.now())
    const handle = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(handle)
  }, [running])

  if (!interview) return null
  const durationMs = interview.config.durationMinutes * 60_000
  const elapsed = elapsedAt({ clock, status, connection }, now)
  const remaining = Math.max(0, durationMs - elapsed)

  return (
    <span
      className={`timer${running ? '' : ' timer--stopped'}`}
      role="timer"
      aria-label="Time remaining"
    >
      {/* A countdown rounds up: it shows 00:01 until the last millisecond has passed. */}
      {formatClock(Math.ceil(remaining / 1000) * 1000)}
    </span>
  )
}
