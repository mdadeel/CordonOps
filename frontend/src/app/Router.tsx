import type { ReactNode } from 'react'
import { useRoute } from '@/shared/hooks/useHashRoute'
import { LandingPage } from '@/landing/LandingPage'
import { AppShell } from '@/layout/AppShell'
import { OverviewPage } from '@/features/overview/OverviewPage'
import { IncidentListPage } from '@/features/incidents/IncidentListPage'
import { IncidentDetailPage } from '@/features/incidents/IncidentDetailPage'
import { ApprovalsPage } from '@/features/approvals/ApprovalsPage'
import { SloPage } from '@/features/slo/SloPage'
import { EvidencePage } from '@/features/evidence/EvidencePage'
import { ChangesPage } from '@/features/changes/ChangesPage'
import { AgentPage } from '@/features/agent/AgentPage'
import { ScenariosPage } from '@/features/scenarios/ScenariosPage'
import { HistoryPage } from '@/features/history/HistoryPage'
import { LearnPage } from '@/features/learn/LearnPage'
import { HealthPage } from '@/features/health/HealthPage'
import { ConfigPage } from '@/features/config/ConfigPage'
import { PageHeader } from '@/shared/ui'

export function Router() {
  const route = useRoute()
  const [path, query = ''] = route.split('?')
  if (path === '/' || path === '') return <LandingPage />

  const params = new URLSearchParams(query)
  const detail = /^\/incidents\/([^/]+)$/.exec(path)
  let page: ReactNode
  if (detail) page = <IncidentDetailPage id={decodeURIComponent(detail[1])} tab={params.get('tab') ?? 'summary'} />
  else if (path === '/overview') page = <OverviewPage />
  else if (path === '/incidents') page = <IncidentListPage />
  else if (path === '/approvals') page = <ApprovalsPage />
  else if (path === '/slo' || path === '/budget') page = <SloPage />
  else if (path === '/evidence') page = <EvidencePage />
  else if (path === '/changes') page = <ChangesPage />
  else if (path === '/agent') page = <AgentPage />
  else if (path === '/scenarios') page = <ScenariosPage selected={params.get('scenario') ?? ''} />
  else if (path === '/history') page = <HistoryPage />
  else if (path === '/learn') page = <LearnPage />
  else if (path === '/health') page = <HealthPage />
  else if (path === '/config') page = <ConfigPage />
  else page = <PageHeader eyebrow="Console" title="Route not found" lead="Choose a page from the console navigation." />

  return <AppShell path={path}>{page}</AppShell>
}
