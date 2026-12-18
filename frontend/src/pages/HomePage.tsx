import { CapabilityBanner } from '../components/CapabilityBanner'
import { HistoryList } from '../components/HistoryList'
import { RoundConfigurator } from '../components/RoundConfigurator'
import { ThemePicker } from '../components/ThemePicker'
import { interviewPath, navigate } from '../router'
import { useBlueprints, useCapabilities } from '../services/queries'

export function HomePage() {
  const blueprints = useBlueprints()
  const capabilities = useCapabilities()

  return (
    <main className="page">
      <header className="page__header page__header--bar">
        <div>
          <h1>Interview Preparator</h1>
          <p className="muted">
            Practise DSA, low-level and high-level design with an AI interviewer.
          </p>
        </div>
        <ThemePicker />
      </header>

      <CapabilityBanner />

      <div className="home">
        {blueprints.isPending && <p className="muted">Loading rounds…</p>}
        {blueprints.isError && (
          <p className="field__error" role="alert">
            Could not load the round types: {blueprints.error.message}
          </p>
        )}
        {blueprints.isSuccess && (
          <RoundConfigurator
            blueprints={blueprints.data}
            capabilities={capabilities.data}
            onCreated={(id) => navigate(interviewPath(id))}
          />
        )}
        <HistoryList />
      </div>
    </main>
  )
}
