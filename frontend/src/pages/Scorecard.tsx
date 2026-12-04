import { useAcceptance } from '../api/queries'
import { Badge, EmptyState, Panel, Td, Th } from '../components/ui'
import { fmtBurn, fmtPct } from '../lib/format'

export function Scorecard() {
  const { data, isPending, isError } = useAcceptance()

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-slate-900">Acceptance Scorecard</h1>
          <p className="text-sm text-slate-500">
            Dynamic parity check against <span className="font-mono">cases-part1.json</span> (corrected reading).
          </p>
        </div>
        {data && (
          <Badge tone={data.passed === data.total ? 'green' : 'amber'}>
            {data.passed} / {data.total} passed
          </Badge>
        )}
      </div>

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
                  <Th>Result</Th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {data.cases.map((c) => (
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
                    <Td>
                      <Badge tone={c.passed ? 'green' : 'red'}>{c.passed ? 'PASS' : 'FAIL'}</Badge>
                    </Td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
    </div>
  )
}
