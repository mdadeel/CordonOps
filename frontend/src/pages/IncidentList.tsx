import { useMutation, useQueryClient } from '@tanstack/react-query'
import { loadScenario } from '../api/client'
import { useIncidents, useScenarios } from '../api/queries'
import { Badge, EmptyState, Panel, SeverityBadge, StatusBadge, Td, Th } from '../components/ui'
import { fmtBurn, fmtInt, fmtLocal, fmtPct, fmtUtc } from '../lib/format'
import { modeLabel } from '../lib/labels'
import { navigate } from '../lib/route'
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
  const qc = useQueryClient()
  const { data, isPending, isError } = useIncidents()
  const { data: scenarios } = useScenarios()

  const replay = useMutation({
    mutationFn: (scenarioId: string) => loadScenario(scenarioId),
    onSuccess: (inc) => {
      qc.setQueryData(['incident', inc.id], inc)
      qc.setQueryData<Incident[]>(['incidents'], (prev) => {
        const rest = (prev ?? []).filter((item) => item.id !== inc.id)
        return [inc, ...rest]
      })
      void qc.invalidateQueries({ queryKey: ['audit-logs'] })
      navigate(`/incidents/${encodeURIComponent(inc.id)}`)
    },
  })

  const merchantRows = (data ?? []).flatMap((inc) =>
    (inc.indicator.merchantSlis ?? []).map((m) => ({ ...m, incidentId: inc.id, scenario: inc.scenario })),
  )

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-semibold tracking-tight text-slate-900">Incidents</h1>
        <p className="text-sm text-slate-500">Edge indicator window 02:00–02:05 (Asia/Dhaka), 3 Dec 2026</p>
      </div>

      <Panel title="Scenario Replay" description="Load any fixture scenario into SQLite and run the deterministic-first pipeline.">
        <div className="flex flex-wrap gap-1.5">
          {(scenarios ?? []).map((sc) => (
            <button
              key={sc.id}
              type="button"
              disabled={replay.isPending}
              onClick={() => replay.mutate(sc.id)}
              className="rounded border border-slate-300 bg-white px-2.5 py-1 font-mono text-xs font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-50"
            >
              Scenario {sc.id}
            </button>
          ))}
        </div>
        {replay.isError && (
          <p className="mt-2 text-xs text-red-700">Failed to load scenario: {(replay.error as Error).message}</p>
        )}
      </Panel>

      {merchantRows.length > 0 && (
        <Panel title="Merchant Watchlist" description="Per-merchant SLIs sliced independently of the global platform average.">
          <div className="flex flex-wrap gap-3">
            {merchantRows.map((m) => (
              <a
                key={`${m.incidentId}-${m.merchant_id}`}
                href={`#/incidents/${m.incidentId}`}
                className={`rounded border px-3 py-2 text-xs ${
                  m.status === 'CRITICAL'
                    ? 'border-red-300 bg-red-50 text-red-900'
                    : 'border-slate-200 bg-slate-50 text-slate-800'
                }`}
              >
                <span className="font-mono font-semibold">{m.merchant_id}</span> ·{' '}
                <span>{fmtPct(m.error_rate, 1)} error</span> ({m.errors}/{m.requests}) ·{' '}
                <Badge tone={m.status === 'CRITICAL' ? 'red' : 'green'}>{m.status}</Badge>
              </a>
            ))}
          </div>
        </Panel>
      )}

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
