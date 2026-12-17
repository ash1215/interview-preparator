import type { RuntimeCapabilities } from '@ip/shared'
import { useCapabilities, useRefreshCapabilities } from '../services/queries'

export interface CapabilityIssue {
  key: string
  severity: 'warning' | 'info'
  text: string
  /** The exact command or step that fixes it, shown on its own line. */
  fix: string | null
}

/** What is wrong with this machine's setup, most important first. Pure, so it is easy to test. */
export function capabilityIssues(capabilities: RuntimeCapabilities): CapabilityIssue[] {
  const issues: CapabilityIssue[] = []
  for (const provider of capabilities.providers) {
    if (!provider.available) {
      issues.push({
        key: `${provider.id}-missing`,
        severity: 'warning',
        text: `${provider.label} is not installed, so it cannot run an interview.`,
        fix: provider.hint,
      })
    } else if (provider.authenticated === false) {
      issues.push({
        key: `${provider.id}-auth`,
        severity: 'warning',
        text: `${provider.label} is installed but not signed in.`,
        fix: provider.hint,
      })
    }
  }
  if (!capabilities.sandbox.reachable) {
    issues.push({
      key: 'sandbox',
      severity: 'info',
      text: `The code runner is not reachable at ${capabilities.sandbox.url}. Interviews work, but code cannot be run yet.`,
      fix: null,
    })
  }
  return issues
}

export function CapabilityBanner() {
  const capabilities = useCapabilities()
  const refresh = useRefreshCapabilities()

  if (capabilities.isError) {
    return (
      <div className="banner banner--warning" role="alert">
        Could not check this machine's setup: {capabilities.error.message}
      </div>
    )
  }
  if (!capabilities.data) return null

  const issues = capabilityIssues(capabilities.data)
  if (issues.length === 0) return null

  return (
    <section className="banner-group" aria-label="Setup issues">
      {issues.map((issue) => (
        <div
          key={issue.key}
          className={`banner banner--${issue.severity}`}
          role={issue.severity === 'warning' ? 'alert' : 'status'}
        >
          <p>{issue.text}</p>
          {issue.fix && <code className="banner__fix">{issue.fix}</code>}
        </div>
      ))}
      <button
        type="button"
        className="button button--small"
        onClick={() => refresh.mutate()}
        disabled={refresh.isPending}
      >
        {refresh.isPending ? 'Checking…' : 'Check again'}
      </button>
    </section>
  )
}
