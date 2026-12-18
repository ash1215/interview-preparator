// Focus and announcement for client-side navigation (PLAN P11.8). Following a link that does not
// reload the page leaves keyboard focus on an element that is gone, and a screen reader says
// nothing. On a route change this sets the page title, moves focus to an empty anchor at the top of
// the page (so the next Tab reaches the first control of the new page), and announces the new page.
// The first render is left alone: the browser already starts a loaded page at the top.
import { useEffect, useRef, useState } from 'react'

export function RouteFocus({ routeKey, title }: { routeKey: string; title: string }) {
  const anchor = useRef<HTMLDivElement>(null)
  // The route this component last handled. Comparing with it (not a "first run" flag) also keeps a
  // development double effect from announcing a page nobody navigated to.
  const handled = useRef<string | null>(null)
  const [announcement, setAnnouncement] = useState('')

  useEffect(() => {
    document.title = title
    const previous = handled.current
    handled.current = routeKey
    if (previous === null || previous === routeKey) return
    anchor.current?.focus({ preventScroll: true })
    setAnnouncement(title)
  }, [routeKey, title])

  return (
    <>
      <div ref={anchor} tabIndex={-1} className="route-anchor" data-testid="route-anchor" />
      <p role="status" className="visually-hidden">
        {announcement}
      </p>
    </>
  )
}
