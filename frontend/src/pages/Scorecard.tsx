import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { loadScenario } from '../api/client'
import { useAcceptance, useCalibration, useObsHealth } from '../api/queries'
import {
  Badge,
  Button,
  DataTable,
  ErrorState,
  LoadingState,
  MeterBar,
  MetricCard,
  PageHeader,
  Panel,
  Td,
  Th,
} from '../components/ui'
import { fmtBurn, fmtInt, fmtLocal, fmtPct } from '../lib/format'
import { navigate } from '../lib/route'

export function Scorecard() {
  const qc = useQueryClient()
  const { data, isPending, isError, error, refetch } = useAcceptance()
  const { data: obs, isPending: obsPending, isError: obsError, error: obsErrObj, refetch: refetchObs } = useObsHealth()
  const {
    data: calibration,
    isPending: calPending,
    isError: calError,
    error: calErrObj,
    refetch: refetchCal,
  } = useCalibration()
  const [inspectError, setInspectError] = useState<string | null>(null)

  const loadMut = useMutation({
    mutationFn: (sid: string) => loadScenario(sid),
    onSuccess: (inc) => {
      setInspectError(null)
      void qc.invalidateQueries({ queryKey: ['incident', inc.id] })
      void qc.invalidateQueries({ queryKey: ['incidents'] })
      void qc.invalidateQueries({ queryKey: ['approvals'] })
      void qc.invalidateQueries({ queryKey: ['sample'] })
      void qc.invalidateQueries({ queryKey: ['audit-logs'] })
      void qc.invalidateQueries({ queryKey: ['notifications'] })
      void qc.invalidateQueries({ queryKey: ['calibration'] })
      void qc.invalidateQueries({ queryKey: ['obs-health'] })
      navigate(`/incidents/${encodeURIComponent(inc.id)}`)
    },
    onError: (err) => {
      setInspectError(err instanceof Error ? err.message : String(err))
    },
  })

  return (
    <div className="space-y-4">
      <PageHeader
        title="Acceptance & Telemetry Scorecard"
        subtitle={
          <>
            Dynamic parity check against <span className="font-mono">cases-part1.json</span> &amp;{' '}
            <span className="font-mono">cases-part2.json</span> plus R13 self-telemetry &amp; R14 calibration.
          </>
        }
        actions={
          data && (
            <Badge tone={data.passed === data.total ? 'green' : 'amber'}>
              {data.passed} / {data.total} passed
            </Badge>
          )
        }
      />

      <Panel title="R14 Calibration Metrics" description="Attribution completeness (not accuracy), abstention discipline, and evidence presence across loaded incidents. Fixtures have no ground-truth labels.">
        {calPending && <LoadingState>Loading calibration metrics…</LoadingState>}
        {calError && (
          <ErrorState
            title="Calibration metrics could not be loaded"
            message={calErrObj instanceof Error ? calErrObj.message : undefined}
            onRetry={() => void refetchCal()}
          />
        )}
        {calibration && (
          <dl className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <MetricCard label="Evaluated incidents" value={fmtInt(calibration.total_incidents)} tone="blue" />
            <div className="space-y-1.5">
              <MetricCard
                label="Attribution completeness"
                value={fmtPct(calibration.attribution_completeness, 1)}
                tone={calibration.attribution_completeness >= 0.85 ? 'green' : calibration.attribution_completeness >= 0.6 ? 'amber' : 'red'}
              />
              <MeterBar
                value={calibration.attribution_completeness * 100}
                max={100}
                tone={calibration.attribution_completeness >= 0.85 ? 'green' : calibration.attribution_completeness >= 0.6 ? 'amber' : 'red'}
                thresholdPct={85}
                label="Attribution completeness"
                heightClass="h-1.5"
              />
            </div>
            <div className="space-y-1.5">
              <MetricCard
                label="Abstention rate"
                value={fmtPct(calibration.abstention_rate, 1)}
                tone="blue"
              />
              <MeterBar
                value={calibration.abstention_rate * 100}
                max={100}
                tone="blue"
                label="Abstention rate"
                heightClass="h-1.5"
              />
            </div>
            <div className="space-y-1.5">
              <MetricCard
                label="Evidence presence"
                value={fmtPct(calibration.evidence_path_validity, 1)}
                tone={calibration.evidence_path_validity >= 0.95 ? 'green' : calibration.evidence_path_validity >= 0.7 ? 'amber' : 'red'}
              />
              <MeterBar
                value={calibration.evidence_path_validity * 100}
                max={100}
                tone={calibration.evidence_path_validity >= 0.95 ? 'green' : calibration.evidence_path_validity >= 0.7 ? 'amber' : 'red'}
                thresholdPct={95}
                label="Evidence presence"
                heightClass="h-1.5"
              />
            </div>
          </dl>
        )}
      </Panel>

      <Panel title="R13 Platform Self-Telemetry" description="Dead-man's switch heartbeat, 14B operational alerts, and recent pipeline spans.">
        {obsPending && <LoadingState>Loading platform telemetry…</LoadingState>}
        {obsError && (
          <ErrorState
            title="Platform telemetry could not be loaded"
            message={obsErrObj instanceof Error ? obsErrObj.message : undefined}
            onRetry={() => void refetchObs()}
          />
        )}
        {obs && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <Badge tone={obs.dead_mans_switch.status === 'alive' ? 'green' : 'red'}>
                Dead-man&apos;s switch: {obs.dead_mans_switch.status}
              </Badge>
              <Badge tone={obs.degraded_mode ? 'amber' : 'green'}>
                {obs.degraded_mode ? `Degraded: ${obs.degraded_reasons.join(', ')}` : 'Normal mode'}
              </Badge>
              <span className="text-[#64748B]">
                Last heartbeat {fmtLocal(obs.dead_mans_switch.last_heartbeat_at)}
              </span>
            </div>

            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              {obs.alerts.map((alert) => (
                <div
                  key={alert.id}
                  className={`rounded-lg border p-3 text-xs ${
                    alert.state === 'firing'
                      ? 'border-red-200 bg-red-50 text-red-900'
                      : 'border-[#E2E8F0] bg-[#F8FAFC] text-[#172033]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono font-semibold">{alert.id}</span>
                    <Badge tone={alert.state === 'firing' ? 'red' : 'green'}>{alert.state}</Badge>
                  </div>
                  <p className="mt-1 text-[#64748B]">{alert.condition}</p>
                </div>
              ))}
            </div>

            {obs.recent_spans && obs.recent_spans.length > 0 ? (
              <div className="space-y-2">
                <h3 className="text-xs font-semibold text-[#172033]">Recent pipeline spans</h3>
                <DataTable
                  caption="Recent pipeline telemetry spans"
                  minWidthClass="min-w-[36rem]"
                  className="rounded border border-[#E2E8F0]"
                >
                  <thead>
                    <tr>
                      <Th>Span</Th>
                      <Th>Kind</Th>
                      <Th>Status</Th>
                      <Th align="right">Duration</Th>
                      <Th>Time</Th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E2E8F0]/60 text-xs">
                    {obs.recent_spans.map((span, idx) => (
                      <tr key={`${span.name}-${span.timestamp}-${idx}`}>
                        <Td className="font-mono text-[#172033]">{span.name}</Td>
                        <Td className="font-mono text-[#64748B]">{span.kind}</Td>
                        <Td>
                          <Badge tone={span.status === 'ok' ? 'green' : 'amber'}>{span.status}</Badge>
                        </Td>
                        <Td align="right" className="font-mono text-[#172033]">
                          {fmtInt(Math.round(span.duration_ms))} ms
                        </Td>
                        <Td className="whitespace-nowrap text-[#64748B]">{fmtLocal(span.timestamp)}</Td>
                      </tr>
                    ))}
                  </tbody>
                </DataTable>
              </div>
            ) : (
              <p className="text-xs text-[#64748B]">No recent pipeline spans recorded.</p>
            )}
          </div>
        )}
      </Panel>

      <Panel
        title={
          data?.cases && data.cases.length > 0
            ? `Scenarios ${data.cases[0].id}–${data.cases[data.cases.length - 1].id} Parity`
            : 'Acceptance Scenarios Parity'
        }
        description="All rates and exclusions computed dynamically from fixtures + slo.yaml."
      >
        {inspectError && (
          <div role="alert" className="mb-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-900">
            Failed to load scenario: {inspectError}
          </div>
        )}
        {isPending && <LoadingState>Evaluating acceptance scenarios…</LoadingState>}
        {isError && (
          <ErrorState
            title="Acceptance scorecard could not be loaded"
            message={error instanceof Error ? error.message : undefined}
            onRetry={() => void refetch()}
          />
        )}
        {data && (
          <DataTable
            caption="Acceptance scenario parity results"
            minWidthClass="min-w-[44rem]"
            className="-m-4"
          >
            <thead>
              <tr>
                <Th>Scenario</Th>
                <Th align="right">Expected Burn</Th>
                <Th align="right">Actual Burn</Th>
                <Th align="right">Expected UV Error</Th>
                <Th align="right">Actual UV Error</Th>
                <Th>Excluded</Th>
                <Th>Result</Th>
                <Th>Action</Th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E2E8F0]/60">
              {data.cases.map((c) => {
                const exclCount = Object.values(c.excluded ?? {}).reduce((sum, n) => sum + n, 0)
                return (
                  <tr key={c.id}>
                    <Td>
                      <span className="font-mono font-medium text-[#172033]">{c.id}</span>{' '}
                      <span className="text-[#64748B]">{c.title}</span>
                    </Td>
                    <Td align="right" className="font-mono">
                      {c.expected_burn == null ? '—' : fmtBurn(c.expected_burn)}
                    </Td>
                    <Td align="right" className="font-mono">
                      {c.actual_burn == null ? '—' : fmtBurn(c.actual_burn)}
                    </Td>
                    <Td align="right" className="font-mono">
                      {c.expected_error_rate == null ? '—' : fmtPct(c.expected_error_rate, 2)}
                    </Td>
                    <Td align="right" className="font-mono">
                      {c.actual_error_rate == null ? '—' : fmtPct(c.actual_error_rate, 2)}
                    </Td>
                    <Td className="font-mono text-xs text-[#64748B]">{fmtInt(exclCount)}</Td>
                    <Td>
                      <Badge tone={c.passed ? 'green' : 'red'}>{c.passed ? 'PASS' : 'FAIL'}</Badge>
                    </Td>
                    <Td>
                      <Button
                        size="sm"
                        variant="secondary"
                        disabled={loadMut.isPending}
                        onClick={() => loadMut.mutate(c.id)}
                      >
                        {loadMut.isPending && loadMut.variables === c.id ? 'Loading…' : 'Inspect'}
                      </Button>
                    </Td>
                  </tr>
                )
              })}
            </tbody>
          </DataTable>
        )}
      </Panel>
    </div>
  )
}
