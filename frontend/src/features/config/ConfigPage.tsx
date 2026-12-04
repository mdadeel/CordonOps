import { useConsole } from '@/state/useConsole'
import { Button, PageHeader, Panel } from '@/shared/ui'

export function ConfigPage() {
  const { state, update, record, notify } = useConsole()
  const canEdit = ['sre', 'platform'].includes(state.role) && (state.telemetryA || state.telemetryB)
  function save() {
    if (!['sre', 'platform'].includes(state.role)) return notify('Only SRE on call or Platform engineer can change SLO settings.')
    if (!state.telemetryA && !state.telemetryB) return notify('Both telemetry paths are down; writes are disabled.')
    record('CONFIG_CHANGED', 'SLO objective and exclusions saved to local demo state.')
    notify('Configuration saved locally. Fixture data was not re-ingested.')
  }
  return <>
    <PageHeader eyebrow="System · Configuration" title="Keep the guardrails explicit." lead="Settings affect the local fixture only. They do not change a cluster or source records." />
    <Panel title="SLO counting">
      <label className="form-stack">Availability objective<select className="ui-select" disabled={!canEdit} value={state.objective} onChange={(event) => update({ objective: Number(event.target.value) })}>{[99.9, 99.5, 99].map((value) => <option key={value} value={value}>{value.toFixed(1)}%</option>)}</select></label>
      <div className="toggle-row"><span>Exclude canary failures</span><input type="checkbox" disabled={!canEdit} checked={state.canaryExcluded} onChange={(event) => update({ canaryExcluded: event.target.checked })} /></div>
      <div className="toggle-row"><span>Exclude mesh rate-limited 429s</span><input type="checkbox" disabled={!canEdit} checked={state.mesh429Excluded} onChange={(event) => update({ mesh429Excluded: event.target.checked })} /></div>
      <div className="toggle-row"><span>Exclude retries</span><input type="checkbox" disabled={!canEdit} checked={state.retriesExcluded} onChange={(event) => update({ retriesExcluded: event.target.checked })} /></div>
      <Button variant="primary" disabled={!canEdit} onClick={save}>Save fixture settings</Button>
    </Panel>
    <Panel title="Remediation guardrails">
      <div className="field-row"><dt>Recent human change</dt><dd className="metric">30 minutes</dd></div>
      <div className="field-row"><dt>Write path</dt><dd>Git Saga only · no direct cluster write</dd></div>
      <div className="field-row"><dt>Guardrail source</dt><dd>Code outside the model; a prompt is not a guardrail.</dd></div>
    </Panel>
  </>
}
