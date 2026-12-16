import { useQuery } from '@tanstack/react-query'
import type { HealthResponse } from '@ip/shared'

// Relative URL: the Vite proxy forwards /api to the backend port from .env. No port here.
async function fetchHealth(): Promise<HealthResponse> {
  const res = await fetch('/api/v1/health')
  if (!res.ok) throw new Error(`Health check failed: HTTP ${res.status}`)
  return (await res.json()) as HealthResponse
}

export function App() {
  const health = useQuery({ queryKey: ['health'], queryFn: fetchHealth, retry: false })

  return (
    <main style={{ fontFamily: 'system-ui, sans-serif', padding: '2rem' }}>
      <h1>Interview Preparator</h1>
      {health.isPending && <p>Checking backend…</p>}
      {health.isError && <p role="alert">Backend unavailable: {health.error.message}</p>}
      {health.isSuccess && (
        <p>
          Backend: <strong>{health.data.status}</strong> ({health.data.service}, API{' '}
          {health.data.apiVersion})
        </p>
      )}
    </main>
  )
}
