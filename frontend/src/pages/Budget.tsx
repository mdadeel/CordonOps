import { useState } from 'react'
import { exportSloSpec } from '../api/client'
import { useIncidents, useSample } from '../api/queries'
import { Badge, Button, EmptyState, Kpi, Panel, Td, Th } from '../components/ui'
import { fmtBurn, fmtInt, fmtPct } from '../lib/format'

// Appendix C: 100 requests per second over 30 days at a 99.9% objective.
const REQUESTS_PER_SECOND = 100
const WINDOW_DAYS = 30
const EXCLUSION_IDS = ['canary-route', 'mesh-local-rate-limit', 'retried-attempt'] as const

export function Budget() {
  const { data: sample, isPending, isError } = useSample()
  const { data: incidents } = useIncidents()
  const [exportedYaml, setExportedYaml] = useState<string | null>(null)

  if (isPending) return <EmptyState>Loading error budget…</EmptyState>
  if (isError) return <EmptyState>The error budget could not be loaded.</EmptyState>

  const objective = sample.objective
  const totalRequests = REQUESTS_PER_SECOND * WINDOW_DAYS * 86400
  const allowedFailures = totalRequests * (1 - objective)
  const worst = incidents?.reduce((a, b) => (b.indicator.errors > a.indicator.errors ? b : a))
  const consumed = worst ? worst.indicator.errors / allowedFailures : 0

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-xl font-semibold text-slate-900">Error budget</h1>
          <p className="text-sm text-slate-500">
            Objective {fmtPct(objective, 1)} over {WINDOW_DAYS} days at {REQUESTS_PER_SECOND} requests per second
          </p>
        </div>
        <div className="flex gap-2">
          <Button onClick={() => void exportSloSpec('openslo').then((r) => setExportedYaml(r.yaml))}>
            Export OpenSLO
          </Button>
          <Button onClick={() => void exportSloSpec('prometheus').then((r) => setExportedYaml(r.yaml))}>
            Export PrometheusRule
          </Button>
        </div>
      </div>

      {exportedYaml && (
        <Panel title="Exported SLO Spec" description="Generated directly from config/slo.yaml.">
          <pre className="max-h-56 overflow-auto rounded bg-slate-900 p-3 font-mono text-xs text-slate-100">
            {exportedYaml}
          </pre>
        </Panel>
      )}

      <dl className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <Kpi label="Objective" value={fmtPct(objective, 1)} sub="user-visible success" />
        <Kpi label="Allowed failures" value={fmtInt(allowedFailures)} sub={`of ${fmtInt(totalRequests)} requests in 30 days`} />
        <Kpi
          label="Consumed by worst incident"
          value={fmtPct(consumed, 2)}
          sub={worst ? `${worst.id}: ${fmtInt(worst.indicator.errors)} failures in the 5-minute window` : undefined}
        />
      </dl>

      {worst && (
        <Panel id="ladder" title={`Burn ladder · ${worst.id}`} description="Long and short windows must both burn to fire a tier.">
          <div className="-m-4 overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200">
              <caption className="sr-only">Burn-rate tiers evaluated for the worst incident</caption>
              <thead className="bg-slate-50">
                <tr>
                  <Th>Tier</Th>
                  <Th align="right">Long window burn</Th>
                  <Th align="right">Short window burn</Th>
                  <Th align="right">Factor</Th>
                  <Th>Result</Th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {worst.indicator.ladder.map((tier) => (
                  <tr key={tier.tier}>
                    <Td>Tier {tier.tier}</Td>
                    <Td align="right">
                      <span className="font-mono">{tier.long === null ? 'not covered' : fmtBurn(tier.long)}</span>
                    </Td>
                    <Td align="right">
                      <span className="font-mono">{tier.short === null ? 'not covered' : fmtBurn(tier.short)}</span>
                    </Td>
                    <Td align="right">
                      <span className="font-mono">{fmtBurn(tier.factor)}</span>
                    </Td>
                    <Td>
                      {tier.firing ? (
                        <Badge tone={tier.action === 'page' ? 'red' : 'amber'}>
                          Fires · {tier.action === 'page' ? 'page' : tier.action}
                        </Badge>
                      ) : (
                        <Badge>Below threshold</Badge>
                      )}
                    </Td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="mt-3 text-xs text-slate-500">
            A tier whose long window the data cannot cover fires on its short window alone, and is marked not
            covered.
          </p>
        </Panel>
      )}

      <Panel id="exclusions" title="Exclusions applied" description="Requests removed from the user-visible rate, by rule.">
        <div className="-m-4 overflow-x-auto">
          <table className="min-w-full divide-y divide-slate-200">
            <caption className="sr-only">Requests removed by each exclusion rule, per incident</caption>
            <thead className="bg-slate-50">
              <tr>
                <Th>Rule</Th>
                {incidents?.map((incident) => (
                  <Th key={incident.id} align="right">
                    {incident.id}
                  </Th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {EXCLUSION_IDS.map((rule) => (
                <tr key={rule}>
                  <Td>
                    <span className="font-mono text-[0.8125rem]">{rule}</span>
                  </Td>
                  {incidents?.map((incident) => (
                    <Td key={incident.id} align="right">
                      {fmtInt(incident.indicator.excluded[rule] ?? 0)}
                    </Td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>
    </div>
  )
}
