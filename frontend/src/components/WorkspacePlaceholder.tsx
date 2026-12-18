import { humanizeKey, humanizeOption } from './schemaForm'
import { useSessionStore } from '../stores/sessionStore'
import { useWorkspaceStore } from '../stores/workspaceStore'

/**
 * Stands in for the editor and whiteboard until Phase 6/8. It shows what the server holds for
 * this interview, read-only: the round settings, the problem text and the workspace files.
 */
export function WorkspacePlaceholder() {
  const interview = useSessionStore((s) => s.interview)
  const workspace = useWorkspaceStore((s) => s.workspace)
  if (!interview) return null

  const activePath = workspace?.activeFilePath ?? null
  const active = activePath ? workspace?.files[activePath] : undefined
  const settings = Object.entries(interview.config).filter(
    ([, value]) => typeof value !== 'object' || Array.isArray(value),
  )

  return (
    <section className="workspace" aria-label="Workspace">
      <h2>Workspace</h2>
      <p className="muted">
        The code editor and whiteboard arrive in a later phase. For now the interviewer talks to you
        in the chat.
      </p>

      {interview.customPrompt && (
        <div className="card">
          <h3>Problem</h3>
          <p className="prewrap">{interview.customPrompt}</p>
        </div>
      )}

      <div className="card">
        <h3>Round settings</h3>
        <dl className="settings">
          {settings.map(([key, value]) => (
            <div key={key} className="settings__row">
              <dt>{humanizeKey(key)}</dt>
              <dd>
                {Array.isArray(value)
                  ? value.map((v: string | number) => humanizeOption(v)).join(', ')
                  : typeof value === 'string' || typeof value === 'number'
                    ? humanizeOption(value)
                    : String(value)}
              </dd>
            </div>
          ))}
        </dl>
      </div>

      {workspace && activePath && (
        <div className="card">
          <h3>
            <code>{activePath}</code>
          </h3>
          <pre className="code" role="group" tabIndex={0} aria-label={`Contents of ${activePath}`}>
            {active?.content || '(empty)'}
          </pre>
        </div>
      )}
    </section>
  )
}
