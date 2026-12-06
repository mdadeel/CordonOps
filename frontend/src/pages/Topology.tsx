import { useIncidents, useSample, useServices, useSloConfig } from '../api/queries'
import { ServiceTopology } from '../components/ServiceTopology'
import { ErrorState, LoadingState, MetricCard, PageHeader, Panel } from '../components/ui'

export function Topology() {
  const { data: servicesData, isLoading: svcLoading, isError: svcError, error: svcErr, refetch } = useServices()
  const { data: incidents } = useIncidents()
  const { data: sample } = useSample()
  const { data: sloConfig } = useSloConfig()

  if (svcLoading) return <LoadingState>Loading service topology…</LoadingState>
  if (svcError) return <ErrorState message={(svcErr as Error)?.message ?? 'Failed to load services'} onRetry={() => refetch()} />

  const serviceList = servicesData?.services ?? []
  const incidentList = incidents ?? sample?.incidents ?? []
  const openCount = incidentList.filter((i) => i.status !== 'RESOLVED').length
  const edgeCount = serviceList.filter((s) => s.edge_path).length

  return (
    <div className="space-y-6">
      <PageHeader
        title="Service Topology & Blast Radius"
        subtitle="Interactive dependency mesh from services.yaml correlated with live incidents and SLO objectives."
      />

      <div className="grid gap-3 sm:grid-cols-3">
        <MetricCard label="Total Services" value={String(serviceList.length)} sub={`${edgeCount} on edge path`} />
        <MetricCard label="Open Incidents" value={String(openCount)} sub={`${incidentList.length} total tracked`} />
        <MetricCard
          label="SLO Policies"
          value={String(Object.keys(sloConfig?.services ?? {}).length)}
          sub="Configured in slo.yaml"
        />
      </div>

      <Panel
        title="Dependency Mesh"
        description="Select a service to trace upstream callers (blast radius) and downstream dependencies."
      >
        <ServiceTopology services={serviceList} incidents={incidentList} sloConfig={sloConfig} />
      </Panel>
    </div>
  )
}
