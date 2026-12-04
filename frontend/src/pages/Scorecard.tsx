import { useMutation, useQueryClient } from '@tanstack/react-query'
import { loadScenario } from '../api/client'
import { useAcceptance, useCalibration, useObsHealth } from '../api/queries'
import { Badge, Button, EmptyState, Kpi, MeterBar, Panel, Td, Th } from '../components/ui'
import { fmtBurn, fmtInt, fmtLocal, fmtPct } from '../lib/format'
import { navigate } from '../lib/route'

export function Scorecard() {
  const qc = useQueryClient()
  const { data, isPending, isError } = useAcceptance()
  const { data: obs } = useObsHealth()
  const { data: calibration } = useCalibration()

  const loadMut = useMutation({
    mutationFn: (sid: string) => loadScenario(sid),
    onSuccess: (inc) => {
      void qc.invalidateQueries({ queryKey: ['incidents'] })
      void qc.invalidateQueries({ queryKey: ['calibration'] })
      void qc.invalidateQueries({ queryKey: ['obs-health'] })
      navigate(`/incidents/${encodeURIComponent(inc.id)}`)
    },
  })

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-slate-900">Acceptance & Telemetry Scorecard</h1>
          <p className="text-sm text-slate-500">
            Dynamic parity check against <span className="font-mono">cases-part1.json</span> plus R13 self-telemetry &amp; R14 calibration.
          </p>
        </div>
        {data && (
          <Badge tone={data.passed === data.total ? 'green' : 'amber'}>
            {data.passed} / {data.total} passed
          </Badge>
        )}
      </div>

      {calibration && (
        <Panel title="R14 Calibration Metrics" description="Attribution precision, abstention discipline, and evidence-path validity across loaded incidents.">
          <dl className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <Kpi label="Evaluated incidents" value={fmtInt(calibration.total_incidents)} tone="sky" />
            <div className="space-y-1.5">
              <Kpi
                label="Attribution precision"
                value={fmtPct(calibration.attribution_precision, 1)}
                tone={calibration.attribution_precision >= 0.85 ? 'green' : calibration.attribution_precision >= 0.6 ? 'amber' : 'red'}
              />
              <MeterBar
                value={calibration.attribution_precision * 100}
                max={100}
                tone={calibration.attribution_precision >= 0.85 ? 'green' : calibration.attribution_precision >= 0.6 ? 'amber' : 'red'}
                thresholdPct={85}
                label="Attribution precision"
                heightClass="h-1.5"
              />
            </div>
            <div className="space-y-1.5">
              <Kpi
                label="Abstention rate"
                value={fmtPct(calibration.abstention_rate, 1)}
                tone="sky"
              />
              <MeterBar
                value={calibration.abstention_rate * 100}
                max={100}
                tone="sky"
                label="Abstention rate"
                heightClass="h-1.5"
              />
            </div>
            <div className="space-y-1.5">
              <Kpi
                label="Evidence validity"
                value={fmtPct(calibration.evidence_path_validity, 1)}
                tone={calibration.evidence_path_validity >= 0.95 ? 'green' : calibration.evidence_path_validity >= 0.7 ? 'amber' : 'red'}
              />
              <MeterBar
                value={calibration.evidence_path_validity * 100}
                max={100}
                tone={calibration.evidence_path_validity >= 0.95 ? 'green' : calibration.evidence_path_validity >= 0.7 ? 'amber' : 'red'}
                thresholdPct={95}
                label="Evidence validity"
                heightClass="h-1.5"
              />
            </div>
          </dl>
        </Panel>
      )}

      {obs && (
        <Panel title="R13 Platform Self-Telemetry" description="Dead-man's switch heartbeat, 14B operational alerts, and recent pipeline spans.">
          <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <Badge tone={obs.dead_mans_switch.status === 'alive' ? 'green' : 'red'}>
                Dead-man&apos;s switch: {obs.dead_mans_switch.status}
              </Badge>
              <Badge tone={obs.degraded_mode ? 'amber' : 'green'}>
                {obs.degraded_mode ? `Degraded: ${obs.degraded_reasons.join(', ')}` : 'Normal mode'}
              </Badge>
              <span className="text-slate-500">
                Last heartbeat {fmtLocal(obs.dead_mans_switch.last_heartbeat_at)}
              </span>
            </div>

            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              {obs.alerts.map((alert) => (
                <div
                  key={alert.id}
                  className={`rounded border p-2.5 text-xs ${
                    alert.state === 'firing'
                      ? 'border-red-300 bg-red-50 text-red-900'
                      : 'border-slate-200 bg-slate-50 text-slate-800'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono font-semibold">{alert.id}</span>
                    <Badge tone={alert.state === 'firing' ? 'red' : 'green'}>{alert.state}</Badge>
                  </div>
                  <p className="mt-1 text-slate-600">{alert.condition}</p>
                </div>
              ))}
            </div>
          </div>
        </Panel>
      )}

      <Panel title="Scenarios A–H Parity" description="All rates and exclusions computed dynamically from fixtures + slo.yaml.">
        {isPending && <EmptyState>Evaluating acceptance scenarios…</EmptyState>}
        {isError && <EmptyState>Acceptance scorecard could not be loaded.</EmptyState>}
        {data && (
          <div className="-m-4 overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200">
              <thead className="bg-slate-50">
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
              <tbody className="divide-y divide-slate-100">
                {data.cases.map((c) => {
                  const exclCount = Object.values(c.excluded ?? {}).reduce((sum, n) => sum + n, 0)
                  return (
                    <tr key={c.id}>
                      <Td>
                        <span className="font-mono font-medium text-slate-900">{c.id}</span>{' '}
                        <span className="text-slate-600">{c.title}</span>
                      </Td>
                      <Td align="right" className="font-mono">
                        {c.expected_burn === null ? '—' : fmtBurn(c.expected_burn)}
                      </Td>
                      <Td align="right" className="font-mono">
                        {fmtBurn(c.actual_burn)}
                      </Td>
                      <Td align="right" className="font-mono">
                        {c.expected_error_rate === null ? '—' : fmtPct(c.expected_error_rate, 2)}
                      </Td>
                      <Td align="right" className="font-mono">
                        {fmtPct(c.actual_error_rate, 2)}
                      </Td>
                      <Td className="font-mono text-xs text-slate-600">{fmtInt(exclCount)}</Td>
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
                          Inspect
                        </Button>
                      </Td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
    </div>
  )
}
