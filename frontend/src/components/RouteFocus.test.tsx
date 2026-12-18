// Focus and announcement on client-side navigation (PLAN P11.8).
import { render, screen } from '@testing-library/react'
import { StrictMode } from 'react'
import { describe, expect, it } from 'vitest'
import { RouteFocus } from './RouteFocus'

function anchor(): HTMLElement {
  return screen.getByTestId('route-anchor')
}

describe('RouteFocus', () => {
  it('sets the title but leaves focus and the live region alone on first load', () => {
    render(<RouteFocus routeKey="home" title="Home title" />)
    expect(document.title).toBe('Home title')
    expect(document.activeElement).toBe(document.body)
    expect(screen.getByRole('status').textContent).toBe('')
  })

  it('moves focus to the anchor and announces the new page when the route changes', () => {
    const { rerender } = render(<RouteFocus routeKey="home" title="Home title" />)
    rerender(<RouteFocus routeKey="report:a" title="Report title" />)
    expect(document.title).toBe('Report title')
    expect(document.activeElement).toBe(anchor())
    expect(screen.getByRole('status').textContent).toBe('Report title')
  })

  it('does not steal focus when the route is unchanged', () => {
    const { rerender } = render(
      <>
        <RouteFocus routeKey="home" title="Home title" />
        <button>Other</button>
      </>,
    )
    screen.getByRole('button', { name: 'Other' }).focus()
    rerender(
      <>
        <RouteFocus routeKey="home" title="Home title" />
        <button>Other</button>
      </>,
    )
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Other' }))
  })

  it('does not announce a page nobody navigated to under StrictMode double effects', () => {
    render(
      <StrictMode>
        <RouteFocus routeKey="home" title="Home title" />
      </StrictMode>,
    )
    expect(document.activeElement).toBe(document.body)
    expect(screen.getByRole('status').textContent).toBe('')
  })

  it('can be focused programmatically but is not in the tab order', () => {
    render(<RouteFocus routeKey="home" title="Home title" />)
    expect(anchor().getAttribute('tabindex')).toBe('-1')
  })
})
