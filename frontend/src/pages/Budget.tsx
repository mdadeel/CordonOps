import { useState } from 'react'
import { exportSloSpec } from '../api/client'
import { useIncidents, useSample, useServices, useSloConfig } from '../api/queries'
import { Badge, Button, EmptyState, Kpi, MeterBar, Panel, Td, Th } from '../components/ui'
import { fmtBurn, fmtInt, fmtPct } from '../lib/format'

const DEFAULT_RPS = 100
const DEFAULT_EXCLUSIONS = ['canary-route', 'mesh-local-rate-limit', 'retried-attempt']

export function Budget() {
  const { data: sample, isPending, isError } = useSample()
  const { data: incidents } = useIncidents()
  const { data: sloCfg } = useSloConfig()
  const { data: svcDirectory } = useServices()
  const [exportedYaml, setExportedYaml] = useState<string | null>(null)
  const [exportError, setExportError] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)

  if (isPending) return <EmptyState>Loading error budget…</EmptyState>
  if (isError) return <EmptyState>The error budget could not be loaded.</EmptyState>

  const primarySvc = sloCfg?.services ? Object.values(sloCfg.services)[0] : undefined
  const objective = primarySvc?.objective ?? sample.objective
  const windowDays = primarySvc?.window_days ?? 30
  const totalRequests = DEFAULT_RPS * windowDays * 86400
  const allowedFailures = totalRequests * (1 - objective)
  const worst =
    incidents && incidents.length > 0
      ? incidents.reduce((a, b) => (b.indicator.errors > a.indicator.errors ? b : a))
      : undefined
  const consumed = worst && allowedFailures > 0 ? worst.indicator.errors / allowedFailures : 0

  const exclusionIds = sloCfg?.exclusions?.length
    ? sloCfg.exclusions.map((e) => e.id)
    : DEFAULT_EXCLUSIONS

  const handleExport = async (fmt: 'openslo' | 'prometheus') => {
    setExportError(null)
    setCopied(false)
    try {
      const res = await exportSloSpec(fmt)
      setExportedYaml(res.yaml)
    } catch (err) {
      setExportError(err instanceof Error ? err.message : String(err))
    }
  }

  const handleCopy = async () => {
    if (!exportedYaml) return
    try {
      await navigator.clipboard.writeText(exportedYaml)
      setCopied(true)
    } catch {
      setExportError('Clipboard access unavailable.')
    }
  }

  const services = svcDirectory?.services ?? []

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-xl font-semibold text-slate-900">Error budget</h1>
          <p className="text-sm text-slate-500">
            Objective {fmtPct(objective, 1)} over {windowDays} days · method{' '}
            <span className="font-mono">{primarySvc?.budgeting_method ?? 'occurrences'}</span>
          </p>
        </div>
        <div className="flex gap-2">
          <Button variant="secondary" onClick={() => void handleExport('openslo')}>
            Export OpenSLO
          </Button>
          <Button variant="secondary" onClick={() => void handleExport('prometheus')}>
            Export PrometheusRule
          </Button>
        </div>
      </div>

      {exportError && (
        <div role="alert" className="rounded-md border border-red-300 bg-red-50 px-3 py-2 text-xs text-red-900">
          Failed to export SLO spec: {exportError}
        </div>
      )}

      {exportedYaml && (
        <Panel title="Exported SLO Spec" description="Generated directly from config/slo.yaml.">
          <div className="mb-2 flex justify-end">
            <Button size="sm" variant="secondary" onClick={() => void handleCopy()}>
              {copied ? 'Copied' : 'Copy YAML'}
            </Button>
          </div>
          <pre className="max-h-56 overflow-auto rounded bg-slate-900 p-3 font-mono text-xs text-slate-100">
            {exportedYaml}
          </pre>
        </Panel>
      )}

      <dl className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <Kpi label="Objective" value={fmtPct(objective, 1)} tone="sky" sub="user-visible success" />
        <Kpi label="Allowed failures" value={fmtInt(allowedFailures)} sub={`of ${fmtInt(totalRequests)} requests in ${windowDays} days`} />
        <Kpi
          label="Consumed by worst incident"
          value={worst ? fmtPct(consumed, 2) : '—'}
          tone={!worst ? 'neutral' : consumed >= 0.75 ? 'red' : consumed >= 0.25 ? 'amber' : 'green'}
          sub={worst ? `${worst.id}: ${fmtInt(worst.indicator.errors)} failures in window` : 'No incidents loaded'}
        />
      </dl>

      {worst && (
        <Panel
          title="30-day error budget consumption"
          description="Share of allowed user-visible failures consumed by the worst active incident (25% warning, 75% critical)."
        >
          <div className="space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="font-medium text-slate-700">
                {worst.id} ({fmtInt(worst.indicator.errors)} / {fmtInt(allowedFailures)} allowed failures)
              </span>
              <span className="font-mono font-semibold text-slate-900">{fmtPct(consumed, 2)} consumed</span>
            </div>
            <MeterBar
              value={Math.min(consumed * 100, 100)}
              max={100}
              tone={consumed >= 0.75 ? 'red' : consumed >= 0.25 ? 'amber' : 'green'}
              thresholdPct={25}
              label={`Error budget consumed ${fmtPct(consumed, 2)}`}
              heightClass="h-3"
            />
            <div className="flex justify-between text-[11px] text-slate-500">
              <span>0%</span>
              <span>25% warn</span>
              <span>100% exhausted</span>
            </div>
          </div>
        </Panel>
      )}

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
                  <Th>Threshold meter</Th>
                  <Th>Result</Th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {worst.indicator.ladder.map((tier) => {
                  const effectiveBurn = Math.max(tier.long ?? 0, tier.short ?? 0)
                  const meterMax = Math.max(tier.factor * 2, effectiveBurn, 1)
                  const thresholdPct = (tier.factor / meterMax) * 100
                  return (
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
                      <Td className="min-w-28">
                        <MeterBar
                          value={effectiveBurn}
                          max={meterMax}
                          tone={tier.firing ? (tier.action === 'page' ? 'red' : 'amber') : 'green'}
                          thresholdPct={thresholdPct}
                          label={`Tier ${tier.tier} burn vs ${fmtBurn(tier.factor)} threshold`}
                        />
                      </Td>
                      <Td>
                        {tier.firing ? (
                          <Badge tone={tier.action === 'page' ? 'red' : 'amber'}>
                            Fires · {tier.action === 'page' ? 'page' : tier.action}
                          </Badge>
                        ) : (
                          <Badge tone="green">Below threshold</Badge>
                        )}
                      </Td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
          <p className="mt-3 text-xs text-slate-500">
            A tier whose long window the data cannot cover fires on its short window alone, and is marked not covered.
          </p>
        </Panel>
      )}

      <Panel id="exclusions" title="Exclusions applied" description="Requests removed from the user-visible rate, by rule.">
        {!incidents || incidents.length === 0 ? (
          <EmptyState>Load an incident to compare exclusion counts per rule.</EmptyState>
        ) : (
          <div className="-m-4 overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200">
              <caption className="sr-only">Requests removed by each exclusion rule, per incident</caption>
              <thead className="bg-slate-50">
                <tr>
                  <Th>Rule</Th>
                  {incidents.map((incident) => (
                    <Th key={incident.id} align="right">
                      {incident.id}
                    </Th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {exclusionIds.map((rule) => (
                  <tr key={rule}>
                    <Td>
                      <span className="font-mono text-[0.8125rem]">{rule}</span>
                    </Td>
                    {incidents.map((incident) => (
                      <Td key={incident.id} align="right">
                        {fmtInt(incident.indicator.excluded[rule] ?? 0)}
                      </Td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>

      {services.length > 0 && (
        <Panel id="services" title="Service directory" description="Edge-path membership and downstream dependencies from config/services.yaml.">
          <div className="-m-4 overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200">
              <thead className="bg-slate-50">
                <tr>
                  <Th>Service</Th>
                  <Th>Owner</Th>
                  <Th>Edge path</Th>
                  <Th>Depends on</Th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {services.map((svc) => (
                  <tr key={svc.id}>
                    <Td className="font-mono">{svc.id}</Td>
                    <Td className="font-mono text-xs text-slate-600">{svc.owner}</Td>
                    <Td>
                      <Badge tone={svc.edge_path ? 'sky' : 'neutral'}>
                        {svc.edge_path ? 'Edge path' : 'Off-edge'}
                      </Badge>
                    </Td>
                    <Td className="font-mono text-xs text-slate-600">
                      {svc.depends_on?.length ? svc.depends_on.join(', ') : '—'}
                    </Td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Panel>
      )}
    </div>
  )
}
