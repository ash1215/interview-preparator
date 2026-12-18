import { Link } from './components/Link'
import { RouteFocus } from './components/RouteFocus'
import { HomePage } from './pages/HomePage'
import { InterviewPage } from './pages/InterviewPage'
import { ReportPage } from './pages/ReportPage'
import { useRoute, type Route } from './router'

const APP_NAME = 'Interview Preparator'

/** The page title for a route. Kept in one place so the tab, history and screen reader agree. */
export function routeTitle(route: Route): string {
  switch (route.name) {
    case 'home':
      return APP_NAME
    case 'interview':
      return `Interview · ${APP_NAME}`
    case 'report':
      return `Report · ${APP_NAME}`
    case 'not_found':
      return `Page not found · ${APP_NAME}`
  }
}

function routeKey(route: Route): string {
  return 'id' in route ? `${route.name}:${route.id}` : route.name
}

function Page({ route }: { route: Route }) {
  switch (route.name) {
    case 'home':
      return <HomePage />
    case 'interview':
      // `key` gives each interview a fresh session, so nothing carries over between them.
      return <InterviewPage key={route.id} interviewId={route.id} />
    case 'report':
      return <ReportPage key={route.id} interviewId={route.id} />
    case 'not_found':
      return (
        <main className="page">
          <h1>Page not found</h1>
          <Link to="/">Back to all interviews</Link>
        </main>
      )
  }
}

export function App() {
  const route = useRoute()
  return (
    <>
      <RouteFocus routeKey={routeKey(route)} title={routeTitle(route)} />
      <Page route={route} />
    </>
  )
}
