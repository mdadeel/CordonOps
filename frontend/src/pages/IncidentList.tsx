import { useIncidents } from '../api/queries'
import { Badge, EmptyState, SeverityBadge, StatusBadge, Td, Th } from '../components/ui'
import { fmtBurn, fmtInt, fmtLocal, fmtUtc } from '../lib/format'
import { modeLabel } from '../lib/labels'
import type { Incident } from '../types'

function causeCell(incident: Incident) {
  const attribution = incident.attribution
  if (!attribution) return <span className="text-slate-500">Not yet attributed</span>
  if (attribution.status === 'attributed' && attribution.object) {
    return (
      <span className="font-mono text-[0.8125rem]">
        {attribution.object} · {attribution.commit}
      </span>
    )
  }
  return (
    <span className="text-slate-700">
      Declined <span className="text-slate-500">({modeLabel(attribution.mode)})</span>
    </span>
  )
}

export function IncidentList() {
  const { data, isPending, isError } = useIncidents()

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-semibold tracking-tight text-slate-900">Incidents</h1>
        <p className="text-sm text-slate-500">Edge indicator window 02:00–02:05 (Asia/Dhaka), 3 Dec 2026</p>
      </div>

      <div className="rounded-md border border-slate-200 bg-white">
        {isPending && <EmptyState>Loading incidents…</EmptyState>}
        {isError && <EmptyState>Incidents could not be loaded.</EmptyState>}
        {data && data.length === 0 && <EmptyState>No open incidents.</EmptyState>}
        {data && data.length > 0 && (
          <ul className="divide-y divide-slate-100 md:hidden" aria-label="Incidents">
            {data.map((incident) => (
              <li key={incident.id} className="space-y-2 p-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <a href={`#/incidents/${incident.id}`} className="font-mono text-sm font-medium text-sky-800 underline-offset-2 hover:underline">
                      {incident.id}
                    </a>
                    <p className="text-sm text-slate-700">{incident.title}</p>
                  </div>
                  <span className="shrink-0 font-mono text-sm">{fmtBurn(incident.indicator.burn)}</span>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <SeverityBadge severity={incident.severity} />
                  {incident.indicator.page && <Badge tone="red">Paged</Badge>}
                  <StatusBadge status={incident.status} />
                </div>
                <p className="text-sm text-slate-600">{causeCell(incident)}</p>
                <p className="text-xs text-slate-500">
                  {fmtInt(incident.indicator.errors)} of {fmtInt(incident.indicator.requests)} failed · detected {fmtLocal(incident.detectedAt)}
                </p>
              </li>
            ))}
          </ul>
        )}
        {data && data.length > 0 && (
          <div className="hidden overflow-x-auto md:block">
          <table className="min-w-[44rem] w-full divide-y divide-slate-200">
            <caption className="sr-only">Incidents with status, severity, burn and cause</caption>
            <thead className="bg-slate-50">
              <tr>
                <Th>Incident</Th>
                <Th>Status</Th>
                <Th>Severity</Th>
                <Th align="right">Burn</Th>
                <Th align="right">Failed requests</Th>
                <Th>Cause</Th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {data.map((incident) => (
                <tr key={incident.id} className="hover:bg-slate-50">
                  <Td>
                    <a href={`#/incidents/${incident.id}`} className="font-medium text-sky-800 underline-offset-2 hover:underline">
                      <span className="font-mono text-[0.8125rem]">{incident.id}</span>
                    </a>
                    <div className="text-slate-600">{incident.title}</div>
                    <div className="text-xs text-slate-500" title={fmtUtc(incident.detectedAt)}>
                      Detected {fmtLocal(incident.detectedAt)}
                    </div>
                  </Td>
                  <Td>
                    <StatusBadge status={incident.status} />
                  </Td>
                  <Td>
                    <div className="flex flex-wrap gap-1">
                      <SeverityBadge severity={incident.severity} />
                      {incident.indicator.page && <Badge tone="red">Paged</Badge>}
                    </div>
                  </Td>
                  <Td align="right">
                    <span className="font-mono">{fmtBurn(incident.indicator.burn)}</span>
                  </Td>
                  <Td align="right">
                    {fmtInt(incident.indicator.errors)}
                    <span className="text-slate-500"> / {fmtInt(incident.indicator.requests)}</span>
                  </Td>
                  <Td>{causeCell(incident)}</Td>
                </tr>
              ))}
            </tbody>
          </table>
          </div>
        )}
      </div>
    </div>
  )
}
