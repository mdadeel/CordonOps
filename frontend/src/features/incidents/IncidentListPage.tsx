import { useState } from 'react'
import { useIncidents } from '@/api/queries'
import { useConsole } from '@/state/useConsole'
import { Button, Chip, EmptyState, PageHeader, Panel } from '@/shared/ui'
import { fmtBurn, fmtInt, fmtLocal } from '@/shared/lib/format'

const FILTERS = ['All', 'Open', 'SEV-1', 'SEV-2', 'Resolved'] as const

export function IncidentListPage() {
  const { data, isPending, isError } = useIncidents()
  const { state } = useConsole()
  const [filter, setFilter] = useState<(typeof FILTERS)[number]>('All')
  const rows = (data ?? []).filter((incident) => {
    if (filter === 'All') return true
    if (filter === 'Open') return incident.status !== 'RESOLVED'
    if (filter === 'Resolved') return incident.status === 'RESOLVED'
    return incident.severity === filter
  })

  return <>
    <PageHeader eyebrow="Operate · Incidents" title="Which incident needs a human?" lead="Open an incident to inspect evidence, attribution, and the exact proposed action." />
    <div className="filters" role="group" aria-label="Filter incidents">
      {FILTERS.map((item) => <button className="filter-button" key={item} type="button" aria-pressed={filter === item} onClick={() => setFilter(item)}>{item}</button>)}
    </div>
    <Panel>
      {isPending && <EmptyState>Loading incidents…</EmptyState>}
      {isError && <EmptyState>Incidents could not be loaded.</EmptyState>}
      {!isPending && !isError && rows.length === 0 && <EmptyState>No incidents match this filter.</EmptyState>}
      {rows.length > 0 && <div className="table-wrap"><table className="ui-table">
        <caption className="sr-only">Incidents with status, severity, burn and cause</caption>
        <thead><tr><th>Incident</th><th>Status</th><th>Severity</th><th>Burn</th><th>Failed requests</th><th>Cause</th></tr></thead>
        <tbody>{rows.map((incident) => <tr key={incident.id}>
          <td><a href={`#/incidents/${incident.id}?tab=summary`}>{incident.id}</a><div>{incident.title}</div><small className="help-text">{fmtLocal(incident.detectedAt)}</small></td>
          <td><Chip tone={incident.status === 'RESOLVED' ? 'lime' : incident.status === 'AWAITING_APPROVAL' ? 'warn' : 'neutral'}>{incident.status.replace(/_/g, ' ')}</Chip></td>
          <td><Chip tone={incident.severity === 'SEV-1' ? 'danger' : 'warn'}>{incident.severity}</Chip></td>
          <td className="metric">{fmtBurn(incident.indicator.burn)}</td>
          <td className="metric">{fmtInt(incident.indicator.errors)} / {fmtInt(incident.indicator.requests)}</td>
          <td>{incident.attribution?.status === 'attributed' ? <span className="mono">{incident.attribution.object}</span> : incident.attribution?.status === 'declined' ? 'Attribution declined' : 'Not yet attributed'}</td>
        </tr>)}</tbody>
      </table></div>}
    </Panel>
    <p className="help-text">Active role: {state.role}. Sample data is fictional and not live.</p>
    <Button onClick={() => { window.location.hash = '#/overview' }}>Back to overview</Button>
  </>
}
