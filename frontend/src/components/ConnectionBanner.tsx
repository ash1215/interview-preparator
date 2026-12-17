import { useSessionStore } from '../stores/sessionStore'

/** Tells the user when the live connection is not working, and when the interview is paused. */
export function ConnectionBanner() {
  const connection = useSessionStore((s) => s.connection)
  const status = useSessionStore((s) => s.status)

  if (connection === 'refused') {
    return (
      <div className="banner banner--warning" role="alert">
        The server closed the connection to this interview. Go back to the list and open it again.
      </div>
    )
  }
  if (connection === 'reconnecting' || connection === 'connecting') {
    return (
      <div className="banner banner--info" role="status">
        {connection === 'connecting'
          ? 'Connecting…'
          : 'Connection lost. Reconnecting… Your messages are kept.'}
      </div>
    )
  }
  if (status === 'paused') {
    return (
      <div className="banner banner--info" role="status">
        The interview is paused. The clock is stopped.
      </div>
    )
  }
  if (status === 'completed' || status === 'abandoned') {
    return (
      <div className="banner banner--info" role="status">
        This interview has ended.
      </div>
    )
  }
  return null
}
