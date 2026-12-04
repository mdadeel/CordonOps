import { useEffect, useState } from 'react'
import { exportSloSpec, getObservations } from '../api/client'
import { useIncidents, useSample, useServices, useSloConfig } from '../api/queries'
import type { ObservationsReport } from '../types'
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
  const {
    data: incidents,
    isError: incidentsError,
    error: incidentsErrObj,
    refetch: refetchIncidents,
  } = useIncidents()
  const {
    data: sloCfg,
    isError: sloError,
    error: sloErrObj,
    refetch: refetchSlo,
  } = useSloConfig()
  const {
    data: svcDirectory,
    isError: servicesError,
    error: servicesErrObj,
    refetch: refetchServices,
  } = useServices()
  const [selectedServiceId, setSelectedServiceId] = useState<string>('')
  const [exportedYaml, setExportedYaml] = useState<string | null>(null)
  const [exportFormat, setExportFormat] = useState<'openslo' | 'prometheus' | null>(null)
  const [exportPending, setExportPending] = useState(false)
  const [exportError, setExportError] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)

  const [calcService, setCalcService] = useState<string>('')
  const [calcTotalRequests, setCalcTotalRequests] = useState<number>(10000)
  const [calcRawFailures, setCalcRawFailures] = useState<number>(150)
  const [calcCanaryExcluded, setCalcCanaryExcluded] = useState<number>(20)
  const [calcRatelimitExcluded, setCalcRatelimitExcluded] = useState<number>(30)
  const [calcRetryExcluded, setCalcRetryExcluded] = useState<number>(10)
  const [obsReport, setObsReport] = useState<ObservationsReport | null>(null)
  const [obsPending, setObsPending] = useState<boolean>(false)
  const [obsError, setObsError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    const timer = setTimeout(() => {
      setObsPending(true)
      setObsError(null)
      getObservations({
        service_name: calcService.trim() || undefined,
        total_requests: calcTotalRequests,
        raw_failures: calcRawFailures,
        canary_excluded: calcCanaryExcluded,
        ratelimit_excluded: calcRatelimitExcluded,
        retry_excluded: calcRetryExcluded,
      })
        .then((report) => {
          if (!cancelled) setObsReport(report)
        })
        .catch((err) => {
          if (!cancelled) setObsError(err instanceof Error ? err.message : String(err))
        })
        .finally(() => {
          if (!cancelled) setObsPending(false)
        })
    }, 150)

    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [
    calcService,
    calcTotalRequests,
    calcRawFailures,
    calcCanaryExcluded,
    calcRatelimitExcluded,
    calcRetryExcluded,
  ])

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

  const sloServiceEntries = sloCfg?.services ? Object.entries(sloCfg.services) : []
  const activeServiceEntry =
    sloServiceEntries.find(([id]) => id === selectedServiceId) ?? sloServiceEntries[0]
  const activeServiceId = activeServiceEntry?.[0]
  const primarySvc = activeServiceEntry?.[1]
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
    setExportPending(true)
    setExportError(null)
    setCopied(false)
    try {
      const res = await exportSloSpec(fmt)
      setExportFormat(fmt)
      setExportedYaml(res.yaml)
    } catch (err) {
      setExportError(err instanceof Error ? err.message : String(err))
    } finally {
      setExportPending(false)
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
  const edgePath = Array.isArray(svcDirectory?.edge_path) ? svcDirectory.edge_path : []
  const knownServiceIds = Array.from(
    new Set([...sloServiceEntries.map(([id]) => id), ...services.map((s) => s.id)]),
  )

  const handleRecalculateObservations = async () => {
    setObsPending(true)
    setObsError(null)
    try {
      const report = await getObservations({
        service_name: calcService.trim() || undefined,
        total_requests: calcTotalRequests,
        raw_failures: calcRawFailures,
        canary_excluded: calcCanaryExcluded,
        ratelimit_excluded: calcRatelimitExcluded,
        retry_excluded: calcRetryExcluded,
      })
      setObsReport(report)
    } catch (err) {
      setObsError(err instanceof Error ? err.message : String(err))
    } finally {
      setObsPending(false)
    }
  }

  return (
    <div className="space-y-4">
      <PageHeader
        title="Error budget"
        subtitle={
          <>
            {activeServiceId ? (
              <>
                <span className="font-mono font-medium text-[#172033]">{activeServiceId}</span> ·{' '}
              </>
            ) : null}
            Objective {fmtPct(objective, 1)} over {windowDays} days · method{' '}
            <span className="font-mono">{primarySvc?.budgeting_method ?? 'occurrences'}</span>
          </>
        }
        actions={
          <>
            {sloServiceEntries.length > 1 && (
              <label className="flex items-center gap-1.5 text-xs text-[#64748B]">
                <span>Service</span>
                <select
                  aria-label="SLO service"
                  value={activeServiceId ?? ''}
                  onChange={(e) => setSelectedServiceId(e.target.value)}
                  className="rounded border border-[#E2E8F0] bg-white px-2 py-1 text-xs font-medium text-[#172033]"
                >
                  {sloServiceEntries.map(([id]) => (
                    <option key={id} value={id}>
                      {id}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <Button variant="secondary" disabled={exportPending} onClick={() => void handleExport('openslo')}>
              {exportPending ? 'Exporting…' : 'Export OpenSLO'}
            </Button>
            <Button variant="secondary" disabled={exportPending} onClick={() => void handleExport('prometheus')}>
              {exportPending ? 'Exporting…' : 'Export PrometheusRule'}
            </Button>
          </>
        }
      />

      {sloError && (
        <ErrorState
          title="SLO configuration could not be loaded"
          message={sloErrObj instanceof Error ? sloErrObj.message : undefined}
          onRetry={() => void refetchSlo()}
        />
      )}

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

      <Panel
        id="sli-calculator"
        title="SLI & Exclusion Calculator"
        description="Live backend computation from GET /api/observations across traffic volume, raw failures, and exclusion rules."
        actions={
          <Button
            size="sm"
            variant="secondary"
            disabled={obsPending}
            onClick={() => void handleRecalculateObservations()}
          >
            {obsPending ? 'Calculating…' : 'Recalculate'}
          </Button>
        }
      >
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
            <label className="flex flex-col gap-1 text-xs text-[#64748B]">
              <span>Service</span>
              {knownServiceIds.length > 0 ? (
                <select
                  aria-label="Calculator service"
                  value={calcService}
                  onChange={(e) => setCalcService(e.target.value)}
                  className="rounded border border-[#E2E8F0] bg-white px-2 py-1.5 font-mono text-xs text-[#172033]"
                >
                  <option value="">Default</option>
                  {knownServiceIds.map((id) => (
                    <option key={id} value={id}>
                      {id}
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  aria-label="Calculator service"
                  type="text"
                  value={calcService}
                  placeholder="default"
                  onChange={(e) => setCalcService(e.target.value)}
                  className="rounded border border-[#E2E8F0] bg-white px-2 py-1.5 font-mono text-xs text-[#172033]"
                />
              )}
            </label>
            <label className="flex flex-col gap-1 text-xs text-[#64748B]">
              <span>Total requests</span>
              <input
                aria-label="Total requests"
                type="number"
                min={0}
                value={calcTotalRequests}
                onChange={(e) => setCalcTotalRequests(Math.max(0, Number(e.target.value) || 0))}
                className="rounded border border-[#E2E8F0] bg-white px-2 py-1.5 font-mono text-xs text-[#172033]"
              />
            </label>
            <label className="flex flex-col gap-1 text-xs text-[#64748B]">
              <span>Raw failures</span>
              <input
                aria-label="Raw failures"
                type="number"
                min={0}
                value={calcRawFailures}
                onChange={(e) => setCalcRawFailures(Math.max(0, Number(e.target.value) || 0))}
                className="rounded border border-[#E2E8F0] bg-white px-2 py-1.5 font-mono text-xs text-[#172033]"
              />
            </label>
            <label className="flex flex-col gap-1 text-xs text-[#64748B]">
              <span>Canary excluded</span>
              <input
                aria-label="Canary excluded"
                type="number"
                min={0}
                value={calcCanaryExcluded}
                onChange={(e) => setCalcCanaryExcluded(Math.max(0, Number(e.target.value) || 0))}
                className="rounded border border-[#E2E8F0] bg-white px-2 py-1.5 font-mono text-xs text-[#172033]"
              />
            </label>
            <label className="flex flex-col gap-1 text-xs text-[#64748B]">
              <span>Rate-limit excluded</span>
              <input
                aria-label="Rate-limit excluded"
                type="number"
                min={0}
                value={calcRatelimitExcluded}
                onChange={(e) => setCalcRatelimitExcluded(Math.max(0, Number(e.target.value) || 0))}
                className="rounded border border-[#E2E8F0] bg-white px-2 py-1.5 font-mono text-xs text-[#172033]"
              />
            </label>
            <label className="flex flex-col gap-1 text-xs text-[#64748B]">
              <span>Retry excluded</span>
              <input
                aria-label="Retry excluded"
                type="number"
                min={0}
                value={calcRetryExcluded}
                onChange={(e) => setCalcRetryExcluded(Math.max(0, Number(e.target.value) || 0))}
                className="rounded border border-[#E2E8F0] bg-white px-2 py-1.5 font-mono text-xs text-[#172033]"
              />
            </label>
          </div>

          {obsError && (
            <ErrorState
              title="Observation calculation failed"
              message={obsError}
              onRetry={() => void handleRecalculateObservations()}
            />
          )}

          {obsReport && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center gap-2">
                <Badge tone={obsReport.page ? 'red' : 'green'}>
                  {obsReport.page ? 'Page firing' : 'No page'}
                </Badge>
                <Badge tone={obsReport.low_traffic_guarded ? 'amber' : 'neutral'}>
                  {obsReport.low_traffic_guarded ? 'Low-traffic guarded' : 'Traffic sufficient'}
                </Badge>
                <Badge tone="neutral">Source: {obsReport.source}</Badge>
              </div>

              <dl className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <MetricCard
                  label="User-visible error rate"
                  value={fmtPct(obsReport.user_visible_error_rate, 3)}
                  tone={obsReport.page ? 'red' : 'blue'}
                  sub={`${fmtInt(obsReport.user_visible_failures)} / ${fmtInt(obsReport.total_requests)} reqs (raw ${fmtPct(obsReport.raw_error_rate, 3)})`}
                />
                <MetricCard
                  label="Burn rate"
                  value={fmtBurn(obsReport.burn_rate)}
                  tone={obsReport.page ? 'red' : obsReport.burn_rate >= 1 ? 'amber' : 'green'}
                  sub={`Objective ${fmtPct(obsReport.objective, 1)}`}
                />
                <MetricCard
                  label="Error budget remaining"
                  value={fmtPct(obsReport.error_budget_remaining, 2)}
                  tone={
                    obsReport.error_budget_remaining <= 0.25
                      ? 'red'
                      : obsReport.error_budget_remaining <= 0.75
                        ? 'amber'
                        : 'green'
                  }
                  sub={`Budget ${fmtInt(obsReport.error_budget)} failures`}
                />
                <MetricCard
                  label="Excluded failures"
                  value={fmtInt(
                    obsReport.exclusions.canary +
                      obsReport.exclusions.ratelimit_429 +
                      obsReport.exclusions.retry_amplification,
                  )}
                  sub={`canary ${fmtInt(obsReport.exclusions.canary)} · 429 ${fmtInt(obsReport.exclusions.ratelimit_429)} · retry ${fmtInt(obsReport.exclusions.retry_amplification)}`}
                />
              </dl>

              {obsReport.merchants.length > 0 && (
                <DataTable
                  caption="Merchant SLI breakdown for calculated observations"
                  minWidthClass="min-w-[30rem]"
                  className="-mx-4 -mb-4"
                >
                  <thead>
                    <tr>
                      <Th>Merchant</Th>
                      <Th align="right">Requests</Th>
                      <Th align="right">Errors</Th>
                      <Th align="right">Error rate</Th>
                      <Th>Status</Th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E2E8F0]/60">
                    {obsReport.merchants.map((m) => (
                      <tr key={m.merchant_id}>
                        <Td className="font-mono">{m.merchant_id}</Td>
                        <Td align="right" className="font-mono">{fmtInt(m.requests)}</Td>
                        <Td align="right" className="font-mono">{fmtInt(m.errors)}</Td>
                        <Td align="right" className="font-mono">{fmtPct(m.error_rate, 2)}</Td>
                        <Td>
                          <Badge tone={m.status === 'CRITICAL' ? 'red' : 'green'}>{m.status}</Badge>
                        </Td>
                      </tr>
                    ))}
                  </tbody>
                </DataTable>
              )}
            </div>
          )}
        </div>
      </Panel>

      <Panel id="exclusions" title="Exclusions applied" description="Requests removed from the user-visible rate, by rule.">
        {incidentsError ? (
          <ErrorState
            title="Incidents could not be loaded"
            message={incidentsErrObj instanceof Error ? incidentsErrObj.message : undefined}
            onRetry={() => void refetchIncidents()}
          />
        ) : !incidents || incidents.length === 0 ? (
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

      {sloServiceEntries.length > 0 && (
        <Panel id="service-slos" title="Configured service SLOs" description="Objectives and error-budget windows from config/slo.yaml.">
          <DataTable
            caption="Configured service SLOs from slo.yaml"
            minWidthClass="min-w-[36rem]"
            className="-m-4"
          >
            <thead>
              <tr>
                <Th>Service</Th>
                <Th align="right">Objective</Th>
                <Th align="right">Window</Th>
                <Th>Budgeting method</Th>
                <Th align="right">Min requests</Th>
                <Th>Edge path</Th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E2E8F0]/60">
              {sloServiceEntries.map(([id, cfg]) => (
                <tr key={id}>
                  <Td className="font-mono">{id}</Td>
                  <Td align="right" className="font-mono">{fmtPct(cfg.objective, 1)}</Td>
                  <Td align="right" className="font-mono">{cfg.window_days}d</Td>
                  <Td className="font-mono text-xs text-[#64748B]">{cfg.budgeting_method}</Td>
                  <Td align="right" className="font-mono">{cfg.min_requests !== undefined ? fmtInt(cfg.min_requests) : '—'}</Td>
                  <Td>
                    <Badge tone={cfg.edge_path ? 'blue' : 'neutral'}>
                      {cfg.edge_path ? 'Edge path' : 'Off-edge'}
                    </Badge>
                  </Td>
                </tr>
              ))}
            </tbody>
          </DataTable>
        </Panel>
      )}

      {servicesError && (
        <ErrorState
          title="Service directory could not be loaded"
          message={servicesErrObj instanceof Error ? servicesErrObj.message : undefined}
          onRetry={() => void refetchServices()}
        />
      )}

      {(services.length > 0 || edgePath.length > 0) && (
        <Panel id="services" title="Service directory" description="Edge-path membership and downstream dependencies from config/services.yaml.">
          {edgePath.length > 0 && (
            <div className="mb-4 rounded-md border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2">
              <div className="mb-1.5 text-[11px] font-medium uppercase tracking-wide text-[#64748B]">
                Edge path topology
              </div>
              <div className="flex flex-wrap items-center gap-1.5 text-xs">
                {edgePath.map((stage, idx) => (
                  <span key={`stage-${idx}`} className="inline-flex flex-wrap items-center gap-1.5">
                    {idx > 0 && <span aria-hidden="true" className="text-[#94A3B8]">→</span>}
                    {Array.isArray(stage) ? (
                      <span className="inline-flex flex-wrap items-center gap-1 rounded border border-[#E2E8F0] bg-white px-1.5 py-0.5">
                        {stage.map((svcName) => (
                          <Badge key={String(svcName)} tone="blue">
                            <span className="font-mono">{String(svcName)}</span>
                          </Badge>
                        ))}
                      </span>
                    ) : (
                      <Badge tone="blue">
                        <span className="font-mono">{String(stage)}</span>
                      </Badge>
                    )}
                  </span>
                ))}
              </div>
            </div>
          )}
          {services.length > 0 && (
            <DataTable
              caption="Service directory with owners, edge-path status, and dependencies"
              minWidthClass="min-w-[36rem]"
              className={edgePath.length > 0 ? '-mx-4 -mb-4' : '-m-4'}
            >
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
          )}
        </Panel>
      )}
    </div>
  )
}
