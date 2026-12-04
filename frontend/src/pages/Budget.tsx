import { useState } from 'react'
import { exportSloSpec } from '../api/client'
import { useIncidents, useSample, useServices, useSloConfig } from '../api/queries'
import {
  Badge,
  Button,
  DataTable,
  EmptyState,
  ErrorState,
  LoadingState,
  MeterBar,
  MetricCard,
  PageHeader,
  Panel,
  Td,
  Th,
} from '../components/ui'
import { fmtBurn, fmtInt, fmtPct } from '../lib/format'
import { navigate } from '../lib/route'

const DEFAULT_RPS = 100
const DEFAULT_EXCLUSIONS = ['canary-route', 'mesh-local-rate-limit', 'retried-attempt']

export function Budget() {
  const { data: sample, isPending, isError, error, refetch } = useSample()
  const { data: incidents } = useIncidents()
  const { data: sloCfg } = useSloConfig()
  const { data: svcDirectory } = useServices()
  const [exportedYaml, setExportedYaml] = useState<string | null>(null)
  const [exportFormat, setExportFormat] = useState<'openslo' | 'prometheus' | null>(null)
  const [exportError, setExportError] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)

  if (isPending) return <LoadingState>Loading error budget…</LoadingState>
  if (isError) {
    return (
      <ErrorState
        title="The error budget could not be loaded"
        message={error instanceof Error ? error.message : undefined}
        onRetry={() => void refetch()}
      />
    )
  }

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
      setExportFormat(fmt)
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
      <PageHeader
        title="Error budget"
        subtitle={
          <>
            Objective {fmtPct(objective, 1)} over {windowDays} days · method{' '}
            <span className="font-mono">{primarySvc?.budgeting_method ?? 'occurrences'}</span>
          </>
        }
        actions={
          <>
            <Button variant="secondary" onClick={() => void handleExport('openslo')}>
              Export OpenSLO
            </Button>
            <Button variant="secondary" onClick={() => void handleExport('prometheus')}>
              Export PrometheusRule
            </Button>
          </>
        }
      />

      {exportError && (
        <div role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-900">
          Failed to export SLO spec: {exportError}
        </div>
      )}

      {exportedYaml && (
        <Panel
          title={`Exported ${exportFormat === 'prometheus' ? 'PrometheusRule' : 'OpenSLO'} Spec`}
          description="Generated directly from config/slo.yaml."
          actions={
            <>
              <Button size="sm" variant="secondary" onClick={() => void handleCopy()}>
                {copied ? 'Copied' : 'Copy YAML'}
              </Button>
              <Button
                size="sm"
                variant="secondary"
                onClick={() => {
                  setExportedYaml(null)
                  setExportFormat(null)
                }}
              >
                Close
              </Button>
            </>
          }
        >
          <pre className="max-h-56 overflow-auto rounded bg-[#172033] p-3 font-mono text-xs text-slate-100">
            {exportedYaml}
          </pre>
        </Panel>
      )}

      <dl className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <MetricCard label="Objective" value={fmtPct(objective, 1)} tone="blue" sub="user-visible success" />
        <MetricCard
          label="Allowed failures"
          value={fmtInt(allowedFailures)}
          sub={`of ${fmtInt(totalRequests)} requests (${windowDays}d · assumed ${DEFAULT_RPS} RPS baseline)`}
        />
        <MetricCard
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
              <span className="font-medium text-[#172033]">
                <a
                  href={`#/incidents/${encodeURIComponent(worst.id)}`}
                  onClick={(e) => {
                    e.preventDefault()
                    navigate(`/incidents/${encodeURIComponent(worst.id)}`)
                  }}
                  className="font-mono text-[#2563EB] underline-offset-2 hover:underline"
                >
                  {worst.id}
                </a>{' '}
                ({fmtInt(worst.indicator.errors)} / {fmtInt(allowedFailures)} allowed failures)
              </span>
              <span className="font-mono font-semibold text-[#172033]">{fmtPct(consumed, 2)} consumed</span>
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
          <DataTable
            caption="Burn-rate tiers evaluated for the worst incident"
            minWidthClass="min-w-[40rem]"
            className="-m-4"
          >
            <thead>
              <tr>
                <Th>Tier</Th>
                <Th align="right">Long window burn</Th>
                <Th align="right">Short window burn</Th>
                <Th align="right">Factor</Th>
                <Th>Threshold meter</Th>
                <Th>Result</Th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E2E8F0]/60">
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
          </DataTable>
          <p className="mt-6 text-xs text-[#64748B]">
            A tier whose long window the data cannot cover fires on its short window alone, and is marked not covered.
          </p>
        </Panel>
      )}

      <Panel id="exclusions" title="Exclusions applied" description="Requests removed from the user-visible rate, by rule.">
        {!incidents || incidents.length === 0 ? (
          <EmptyState
            action={
              <Button onClick={() => navigate('/incidents')}>Load a scenario</Button>
            }
          >
            Load an incident to compare exclusion counts per rule.
          </EmptyState>
        ) : (
          <DataTable
            caption="Requests removed by each exclusion rule, per incident"
            minWidthClass="min-w-[32rem]"
            className="-m-4"
          >
            <thead>
              <tr>
                <Th>Rule</Th>
                {incidents.map((incident) => (
                  <Th key={incident.id} align="right">
                    <a
                      href={`#/incidents/${encodeURIComponent(incident.id)}`}
                      onClick={(e) => {
                        e.preventDefault()
                        navigate(`/incidents/${encodeURIComponent(incident.id)}`)
                      }}
                      className="font-mono text-[#2563EB] underline-offset-2 hover:underline"
                    >
                      {incident.id}
                    </a>
                  </Th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E2E8F0]/60">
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
          </DataTable>
        )}
      </Panel>

      {services.length > 0 && (
        <Panel id="services" title="Service directory" description="Edge-path membership and downstream dependencies from config/services.yaml.">
          <DataTable minWidthClass="min-w-[36rem]" className="-m-4">
            <thead>
              <tr>
                <Th>Service</Th>
                <Th>Owner</Th>
                <Th>Edge path</Th>
                <Th>Depends on</Th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E2E8F0]/60">
              {services.map((svc) => (
                <tr key={svc.id}>
                  <Td className="font-mono">{svc.id}</Td>
                  <Td className="font-mono text-xs text-[#64748B]">{svc.owner}</Td>
                  <Td>
                    <Badge tone={svc.edge_path ? 'blue' : 'neutral'}>
                      {svc.edge_path ? 'Edge path' : 'Off-edge'}
                    </Badge>
                  </Td>
                  <Td className="font-mono text-xs text-[#64748B]">
                    {svc.depends_on?.length ? svc.depends_on.join(', ') : '—'}
                  </Td>
                </tr>
              ))}
            </tbody>
          </DataTable>
        </Panel>
      )}
    </div>
  )
}
