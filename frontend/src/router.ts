// Two routes do not justify a router dependency: `/` and `/interviews/:id`.
import { useSyncExternalStore } from 'react'

export type Route = { name: 'home' } | { name: 'interview'; id: string } | { name: 'not_found' }

// Same shape as the backend's INTERVIEW_ID_PATTERN: letters, digits, dashes.
const INTERVIEW_PATH = /^\/interviews\/([A-Za-z0-9-]{1,100})\/?$/

export function parseRoute(pathname: string): Route {
  if (pathname === '/' || pathname === '') return { name: 'home' }
  const match = INTERVIEW_PATH.exec(pathname)
  if (match?.[1]) return { name: 'interview', id: match[1] }
  return { name: 'not_found' }
}

export function interviewPath(id: string): string {
  return `/interviews/${id}`
}

const listeners = new Set<() => void>()

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  window.addEventListener('popstate', listener)
  return () => {
    listeners.delete(listener)
    window.removeEventListener('popstate', listener)
  }
}

export function navigate(path: string): void {
  if (window.location.pathname === path) return
  window.history.pushState(null, '', path)
  for (const listener of listeners) listener()
}

export function useRoute(): Route {
  const pathname = useSyncExternalStore(subscribe, () => window.location.pathname)
  return parseRoute(pathname)
}
