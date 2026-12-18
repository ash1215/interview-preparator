// Routing, titles and focus at the App level (PLAN P11.8). The pages are stubbed: their own tests
// cover their behaviour, and this one is about what happens when the route changes.
import { act, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('./pages/HomePage', () => ({ HomePage: () => <main>home page</main> }))
vi.mock('./pages/InterviewPage', () => ({
  InterviewPage: ({ interviewId }: { interviewId: string }) => <main>interview {interviewId}</main>,
}))
vi.mock('./pages/ReportPage', () => ({
  ReportPage: ({ interviewId }: { interviewId: string }) => <main>report {interviewId}</main>,
}))

import { App, routeTitle } from './App'
import { navigate, parseRoute } from './router'

beforeEach(() => {
  window.history.replaceState(null, '', '/')
})

afterEach(() => {
  window.history.replaceState(null, '', '/')
})

describe('routeTitle', () => {
  it('gives every route a distinct, non-empty title', () => {
    const titles = ['/', '/interviews/abc', '/interviews/abc/report', '/nowhere'].map((path) =>
      routeTitle(parseRoute(path)),
    )
    expect(new Set(titles).size).toBe(titles.length)
    for (const title of titles) expect(title.trim()).not.toBe('')
  })
})

describe('App navigation', () => {
  it('sets the title for the page it loads on', () => {
    window.history.replaceState(null, '', '/interviews/abc')
    render(<App />)
    expect(document.title).toBe(routeTitle({ name: 'interview', id: 'abc' }))
    expect(document.activeElement).toBe(document.body)
  })

  it('updates the title, moves focus to the top and announces the page on navigation', () => {
    render(<App />)
    expect(screen.getByText('home page')).toBeTruthy()
    const homeTitle = document.title

    act(() => navigate('/interviews/abc/report'))

    expect(screen.getByText('report abc')).toBeTruthy()
    expect(document.title).not.toBe(homeTitle)
    expect(document.title).toBe(routeTitle({ name: 'report', id: 'abc' }))
    expect(document.activeElement).toBe(screen.getByTestId('route-anchor'))
    expect(screen.getByRole('status').textContent).toBe(document.title)
  })

  it('treats going to a different interview as a new page', () => {
    window.history.replaceState(null, '', '/interviews/one')
    render(<App />)
    screen.getByText('interview one')

    act(() => navigate('/interviews/two'))

    expect(screen.getByText('interview two')).toBeTruthy()
    expect(document.activeElement).toBe(screen.getByTestId('route-anchor'))
  })

  it('handles the browser back button the same way', () => {
    render(<App />)
    act(() => navigate('/interviews/abc'))
    // What the browser does on Back: change the URL, then fire popstate.
    act(() => {
      window.history.replaceState(null, '', '/')
      window.dispatchEvent(new PopStateEvent('popstate'))
    })
    expect(screen.getByText('home page')).toBeTruthy()
    expect(document.activeElement).toBe(screen.getByTestId('route-anchor'))
  })

  it('shows a headed not-found page with a way back', () => {
    window.history.replaceState(null, '', '/nowhere')
    render(<App />)
    expect(screen.getByRole('heading', { level: 1, name: 'Page not found' })).toBeTruthy()
    expect(screen.getByRole('link', { name: 'Back to all interviews' })).toBeTruthy()
  })
})
