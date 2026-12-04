import { Shell } from './components/Shell'
import { useRoute } from './lib/route'
import { Approvals } from './pages/Approvals'
import { Budget } from './pages/Budget'
import { IncidentDetail } from './pages/IncidentDetail'
import { IncidentList } from './pages/IncidentList'
import { Scorecard } from './pages/Scorecard'

export default function App() {
  const path = useRoute()
  const detail = /^\/incidents\/([^/]+)$/.exec(path)

  if (detail) {
    return (
      <Shell active="incidents">
        <IncidentDetail id={decodeURIComponent(detail[1])} />
      </Shell>
    )
  }
  if (path === '/approvals') {
    return (
      <Shell active="approvals">
        <Approvals />
      </Shell>
    )
  }
  if (path === '/budget') {
    return (
      <Shell active="budget">
        <Budget />
      </Shell>
    )
  }
  if (path === '/scorecard') {
    return (
      <Shell active="scorecard">
        <Scorecard />
      </Shell>
    )
  }
  return (
    <Shell active="incidents">
      <IncidentList />
    </Shell>
  )
}
