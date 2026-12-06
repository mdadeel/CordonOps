import { Component, Suspense, lazy, useEffect, type ErrorInfo, type ReactNode } from 'react'
import { Shell } from './components/Shell'
import { Mono } from './components/ui'
import { useRoute } from './lib/route'
import { Alerts } from './pages/Alerts'
import { Approvals } from './pages/Approvals'
import { Budget } from './pages/Budget'
import { IncidentDetail } from './pages/IncidentDetail'
import { IncidentList } from './pages/IncidentList'
import { Memory } from './pages/Memory'
import { Overview } from './pages/Overview'
import { Scorecard } from './pages/Scorecard'
import { Topology } from './pages/Topology'

const LandingPage = lazy(() => import('./landing/LandingPage'))

class ConsoleErrorBoundary extends Component<
  { children: ReactNode },
  { hasError: boolean; message: string }
> {
  state = { hasError: false, message: '' }

  static getDerivedStateFromError(error: Error) {
    return { hasError: true, message: error.message }
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('Console render error:', error, info)
  }

  render() {
    if (this.state.hasError) {
      return (
        <div role="alert" className="rounded-md border border-red-300 bg-red-50 p-4 text-sm text-red-900">
          <p className="font-semibold">Console failed to render this view</p>
          <p className="mt-1"><Mono className="text-xs">{this.state.message}</Mono></p>
          <button
            type="button"
            onClick={() => this.setState({ hasError: false, message: '' })}
            className="mt-3 rounded border border-red-400 bg-white px-2.5 py-1 text-xs font-medium text-red-900 hover:bg-red-100"
          >
            Retry view
          </button>
        </div>
      )
    }
    return this.props.children
  }
}

export default function App() {
  const path = useRoute()
  const detail = /^\/incidents\/([^/]+)$/.exec(path)

  useEffect(() => {
    window.scrollTo(0, 0)
  }, [path])

  if (path === '/') {
    return (
      <Suspense fallback={<div className="min-h-screen bg-canvas" />}>
        <LandingPage />
      </Suspense>
    )
  }

  if (detail) {
    const incidentId = decodeURIComponent(detail[1])
    return (
      <Shell active="incidents">
        <ConsoleErrorBoundary key={incidentId}>
          <IncidentDetail key={incidentId} id={incidentId} />
        </ConsoleErrorBoundary>
      </Shell>
    )
  }
  if (path === '/overview') {
    return (
      <Shell active="overview">
        <ConsoleErrorBoundary>
          <Overview />
        </ConsoleErrorBoundary>
      </Shell>
    )
  }
  if (path === '/alerts') {
    return (
      <Shell active="alerts">
        <ConsoleErrorBoundary>
          <Alerts />
        </ConsoleErrorBoundary>
      </Shell>
    )
  }
  if (path === '/approvals') {
    return (
      <Shell active="approvals">
        <ConsoleErrorBoundary>
          <Approvals />
        </ConsoleErrorBoundary>
      </Shell>
    )
  }
  if (path === '/budget' || path === '/slo') {
    return (
      <Shell active="budget">
        <ConsoleErrorBoundary>
          <Budget />
        </ConsoleErrorBoundary>
      </Shell>
    )
  }
  if (path === '/topology') {
    return (
      <Shell active="topology">
        <ConsoleErrorBoundary>
          <Topology />
        </ConsoleErrorBoundary>
      </Shell>
    )
  }
  if (path === '/memory') {
    return (
      <Shell active="memory">
        <ConsoleErrorBoundary>
          <Memory />
        </ConsoleErrorBoundary>
      </Shell>
    )
  }
  if (path === '/scorecard') {
    return (
      <Shell active="scorecard">
        <ConsoleErrorBoundary>
          <Scorecard />
        </ConsoleErrorBoundary>
      </Shell>
    )
  }
  return (
    <Shell active="incidents">
      <ConsoleErrorBoundary>
        <IncidentList />
      </ConsoleErrorBoundary>
    </Shell>
  )
}
