import { Link } from './components/Link'
import { HomePage } from './pages/HomePage'
import { InterviewPage } from './pages/InterviewPage'
import { ReportPage } from './pages/ReportPage'
import { useRoute } from './router'

export function App() {
  const route = useRoute()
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
