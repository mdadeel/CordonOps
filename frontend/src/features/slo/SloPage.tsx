import { useSample } from '@/api/queries'
import { useConsole } from '@/state/useConsole'
import { Button, Chip, PageHeader, Panel, Stat } from '@/shared/ui'
import { fmtBurn, fmtInt, fmtPct } from '@/shared/lib/format'

const TIERS = [
  { factor: 14.4, windows: '1h + 5m', action: 'page' },
  { factor: 6, windows: '6h + 30m', action: 'page' },
  { factor: 3, windows: '1d + 2h', action: 'ticket' },
  { factor: 1, windows: '3d + 6h', action: 'ticket' },
]

export function SloPage() {
  const { data, isPending, isError } = useSample()
  const { state, update, record, notify } = useConsole()
  if (isPending) return <p className="empty-state">Loading SLO data…</p>
  if (isError || !data) return <p className="empty-state">SLO data could not be loaded.</p>
  const selected = ['A', 'B', 'C', 'D'].includes(state.selectedScenario) ? state.selectedScenario : 'A'
  const source = data.incidents.find((item) => item.scenario === selected) ?? data.incidents[0]
  const scenario = selected === 'B' && state.canaryExcluded
    ? { total: 25758, failed: 18, sli: 1 - 18 / 25758, blast: 'Stable edge traffic; canary failures excluded' }
    : selected === 'B'
      ? { total: 30000, failed: 4260, sli: 0.858, blast: 'Canary included in edge SLI' }
      : selected === 'C'
        ? { total: null, failed: null, sli: null, blast: state.mesh429Excluded ? '9,000 mesh 429s excluded; base request count unavailable' : 'Mesh 429 exclusion off; base request count unavailable' }
        : selected === 'D' && state.retriesExcluded
          ? { total: 30000, failed: 1200, sli: 0.96, blast: 'Retries excluded from request SLI' }
          : selected === 'D'
            ? { total: 32400, failed: 3600, sli: 1 - 3600 / 32400, blast: 'Retry attempts included' }
            : { total: source.indicator.requests, failed: source.indicator.errors, sli: 1 - source.indicator.uvErrorRate, blast: source.indicator.blast }
  const errorRate = scenario.sli === null ? null : 1 - scenario.sli
  const budgetRate = 1 - state.objective / 100
  const burn = errorRate !== null && budgetRate > 0 ? errorRate / budgetRate : null
  const enoughLongData = source.indicator.longBurn !== null
  const countNote = scenario.total === null || scenario.failed === null
    ? scenario.blast
    : `${fmtInt(scenario.failed)} / ${fmtInt(scenario.total)} failed · ${scenario.blast}`

  function changeScenario(letter: string) {
    if (!['sre', 'platform'].includes(state.role)) return notify('Only SRE on call or Platform engineer can change the SLO scenario.')
    if (!state.telemetryA && !state.telemetryB) return notify('Both telemetry paths are down; writes are disabled.')
    update({ selectedScenario: letter })
    record('SCENARIO_SELECTED', `SLO scenario ${letter} selected.`)
  }

  function changeObjective(value: number) {
    if (!['sre', 'platform'].includes(state.role)) return notify('Only SRE on call or Platform engineer can change the objective.')
    update({ objective: value })
    record('SLO_CONFIG_CHANGED', `Objective changed to ${value}%. Fixture data was not re-ingested.`)
  }

  return <>
    <PageHeader eyebrow="Analyze · R1 · R8" title="Is it actually burning — or is the dashboard lying?" lead="Request-based SLO measured at gateway-edge. Long-window data is unavailable, so one short window cannot page alone." />
    <div className="filters" role="group" aria-label="Select SLO scenario">    {['A', 'B', 'C', 'D'].map((letter) => <button key={letter} className="filter-button" type="button" aria-pressed={selected === letter} onClick={() => changeScenario(letter)}>{`Scenario ${letter}`}</button>)}</div>
    <div className="content-grid grid-4">
      <Stat label="User-visible SLI" value={scenario.sli === null ? 'Not available' : fmtPct(scenario.sli, 2)} note={countNote} />
      <Stat label="Burn · short window" value={burn === null ? 'Not available' : fmtBurn(burn)} note="Long window unavailable." />
      <Stat label="SLO objective" value={fmtPct(state.objective / 100, 1)} note="Rolling 30-day target." />
      <Stat label="30-day budget" value="Not available" note="A 30-day history is not included in this fixture." />
    </div>
    <div className="content-grid grid-2">
      <Panel title="Objective and counting">
        <label className="form-stack">Objective selector<select className="ui-select" value={state.objective} onChange={(event) => changeObjective(Number(event.target.value))}>
          {[99.9, 99.5, 99].map((value) => <option key={value} value={value}>{value.toFixed(1)}%</option>)}
        </select></label>
        <p className="help-text">Scenario {selected} · {scenario.blast}. The source data is unchanged.</p>
        <div className="toggle-row"><span>Exclude canary failures</span><input type="checkbox" disabled={!['sre', 'platform'].includes(state.role) || (!state.telemetryA && !state.telemetryB)} checked={state.canaryExcluded} onChange={(event) => update({ canaryExcluded: event.target.checked })} /></div>
        <div className="toggle-row"><span>Exclude mesh rate-limited 429s</span><input type="checkbox" disabled={!['sre', 'platform'].includes(state.role) || (!state.telemetryA && !state.telemetryB)} checked={state.mesh429Excluded} onChange={(event) => update({ mesh429Excluded: event.target.checked })} /></div>
        <div className="toggle-row"><span>Exclude retries</span><input type="checkbox" disabled={!['sre', 'platform'].includes(state.role) || (!state.telemetryA && !state.telemetryB)} checked={state.retriesExcluded} onChange={(event) => update({ retriesExcluded: event.target.checked })} /></div>
        <Button onClick={() => { record('SLO_EXCLUSIONS_CHANGED', 'Exclusion selection updated; source data was not re-ingested.'); notify('Fixture SLO view updated.') }}>Save counting rules</Button>
      </Panel>
      <Panel title="Burn ladder"><div className="table-wrap"><table className="ui-table"><thead><tr><th>Tier</th><th>Windows</th><th>Factor</th><th>Long window</th><th>Result</th></tr></thead><tbody>
        {TIERS.map((tier, index) => <tr key={tier.factor}><td>Tier {index + 1}</td><td>{tier.windows}</td><td className="metric">{tier.factor}×</td><td>{source.indicator.longBurn === null ? <Chip tone="warn">NOT COVERED</Chip> : fmtBurn(source.indicator.longBurn)}</td><td>{burn !== null && burn >= tier.factor && enoughLongData ? tier.action : 'Below threshold'}</td></tr>)}
      </tbody></table></div><p className="help-text">Both long and short windows must exceed a tier. No long-window data is fabricated.</p></Panel>
    </div>
    <Panel title="Measured request window">
      <div className="field-row"><dt>Window</dt><dd>{data.window.start} → {data.window.end}</dd></div>
      <div className="field-row"><dt>Requests</dt><dd className="metric">{scenario.total === null ? 'Not available' : fmtInt(scenario.total)}</dd></div>
      <div className="field-row"><dt>Failed</dt><dd className="metric">{scenario.failed === null ? 'Not available' : fmtInt(scenario.failed)}</dd></div>
      <div className="field-row"><dt>Budget used</dt><dd><Chip tone="warn">Short-window measure only</Chip></dd></div>
    </Panel>
  </>
}
