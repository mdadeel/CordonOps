import { useState } from 'react'
import type { FormEvent } from 'react'
import { useIncident } from '@/api/queries'
import { useConsole } from '@/state/useConsole'
import { Button, Chip, EmptyState, PageHeader, Panel } from '@/shared/ui'
import { fmtBurn, fmtInt, fmtPct, fmtLocal } from '@/shared/lib/format'

const TABS = ['summary', 'evidence', 'plan', 'verify', 'agent', 'history'] as const
const LABELS: Record<(typeof TABS)[number], string> = { summary: 'Summary', evidence: 'Evidence', plan: 'Plan & actions', verify: 'Verify & close', agent: 'Agent trajectory', history: 'History' }

export function IncidentDetailPage({ id, tab }: { id: string; tab: string }) {
  const { data: incident, isPending, isError } = useIncident(id)
  const { state, update, record, notify } = useConsole()
  const [reason, setReason] = useState('')
  const [evidenceChecked, setEvidenceChecked] = useState({ metric: true, log: true, trace: true })
  const activeTab = TABS.includes(tab as (typeof TABS)[number]) ? tab : 'summary'

  if (isPending) return <EmptyState>Loading incident…</EmptyState>
  if (isError) return <EmptyState>The incident could not be loaded.</EmptyState>
  if (!incident) return <EmptyState>No incident {id} was found.</EmptyState>

  const interactive = id === 'INC-A'
  const canDecide = state.role === 'sre' || state.role === 'platform'
  const canAttribute = canDecide || state.role === 'owner'
  const isReadOnly = !state.telemetryA && !state.telemetryB
  const status = interactive ? state.incidentStatus : incident.status
  const attribution = incident.attribution

  function decideAttribution(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!interactive || !['sre', 'platform', 'owner'].includes(state.role)) return notify('This role cannot confirm attribution.')
    if (isReadOnly) return notify('Both telemetry paths are down; writes are disabled.')
    if (!reason.trim() || !Object.values(evidenceChecked).every(Boolean)) return notify('A reason and metric, log, and trace evidence are required.')
    update({ attributionConfirmed: true, incidentStatus: 'AWAITING_APPROVAL', approval: 'pending' })
    record('ATTRIBUTION_CONFIRMED', `Attribution accepted for ${id}: ${reason.trim()}`)
    setReason('')
    notify('Attribution recorded. ACT-003 is waiting for a named human.')
  }

  function approve() {
    if (!interactive || !canDecide) return notify('Approval requires SRE on call or Platform engineer.')
    if (isReadOnly) return notify('Both telemetry paths are down; writes are disabled.')
    update({ approval: 'approved', approvedBy: state.role })
    record('APPROVED', `ACT-003 approved by ${state.role}.`)
    notify('Exact action approved.')
  }

  function execute() {
    if (!interactive || !canDecide) return notify('Execution requires SRE on call or Platform engineer.')
    if (isReadOnly) return notify('Both telemetry paths are down; writes are disabled.')
    if (state.killSwitch || state.autonomy === 0) return notify('Execution blocked at L0.')
    if (state.approval !== 'approved') return notify('Approval missing. Approve the exact action first.')
    if (!state.workerUp) {
      update({ workerQueued: true })
      record('OUTBOX_ACCEPTED', 'Execution queued because the worker is down.')
      return notify('Queued in the outbox. No production action ran.')
    }
    update({ incidentStatus: 'VERIFYING', workerQueued: false })
    record('EXECUTION_COMPLETE', 'Fixture Git Saga completed; human verification is required.', true)
    notify('Fixture Git Saga completed. Verify recovery before closing.')
  }

  function verify(recovered: boolean) {
    if (!interactive || !canDecide) return notify('Verification requires SRE on call or Platform engineer.')
    if (status !== 'VERIFYING') return notify('Verification is available only after the fixture action completes.')
    update({ verified: recovered, verificationResult: recovered ? 'recovered' : 'not recovered', incidentStatus: recovered ? 'VERIFYING' : 'PLANNING' })
    record('VERIFICATION', `Human recorded ${recovered ? 'recovery' : 'no recovery'}.`)
    notify(recovered ? 'Recovery recorded. An SRE can close the incident.' : 'No recovery recorded. Incident returned to planning.')
  }

  function closeIncident() {
    if (state.role !== 'sre') return notify('Only SRE on call can close this incident.')
    if (!state.verified || state.verificationResult !== 'recovered') return notify('Close requires a recovered verification.')
    update({ incidentStatus: 'RESOLVED' })
    record('CLOSED', `${id} resolved after human verification.`)
    notify('Incident closed.')
  }

  return <>
    <PageHeader eyebrow={`Incident detail · Scenario ${incident.scenario}`} title={incident.title} lead={`${id} · opened ${fmtLocal(incident.detectedAt)} · fixture record`}>
      {!interactive && <Chip tone="warn">READ ONLY FIXTURE</Chip>}
    </PageHeader>
    <div className="row"><Chip tone={incident.severity === 'SEV-1' ? 'danger' : 'warn'}>{incident.severity}</Chip><Chip>{status.replace(/_/g, ' ')}</Chip><Chip>Scenario {incident.scenario}</Chip></div>
    <div className="lifecycle" aria-label={`Incident lifecycle: ${status}`}>{['DETECTED', 'ATTRIBUTING', 'ATTRIBUTED', 'AWAITING_APPROVAL', 'EXECUTING', 'VERIFYING', 'RESOLVED'].map((step) => <span key={step} className={status === step ? 'current' : ''}>{step.replace(/_/g, ' ')}</span>)}</div>
    <nav className="tab-list" aria-label="Incident detail tabs">{TABS.map((item) => <a key={item} href={`#/incidents/${id}?tab=${item}`} aria-current={activeTab === item ? 'page' : undefined}>{LABELS[item]}</a>)}</nav>

    {activeTab === 'summary' && <div className="content-grid grid-2">
      <Panel title="Measured impact">
        <dl><div className="field-row"><dt>User-visible SLI</dt><dd className="metric">{fmtPct(1 - incident.indicator.uvErrorRate, 2)}</dd></div>
          <div className="field-row"><dt>Burn rate</dt><dd className="metric">{fmtBurn(incident.indicator.burn)}</dd></div>
          <div className="field-row"><dt>Failed requests</dt><dd className="metric">{fmtInt(incident.indicator.errors)} of {fmtInt(incident.indicator.requests)}</dd></div>
          <div className="field-row"><dt>Impact</dt><dd>{incident.indicator.blast}</dd></div></dl>
        <p>{incident.sevReason}</p>
      </Panel>
      <Panel title="Attributed cause">
        {attribution?.status === 'attributed' ? <dl>
          <div className="field-row"><dt>Object</dt><dd className="mono">{attribution.object}</dd></div>
          <div className="field-row"><dt>Field</dt><dd className="mono">{attribution.field}</dd></div>
          <div className="field-row"><dt>Old → new</dt><dd className="mono">{attribution.previous} → {attribution.current}</dd></div>
          <div className="field-row"><dt>Commit</dt><dd className="mono">{attribution.commit}</dd></div>
          <div className="field-row"><dt>Mechanism</dt><dd>{attribution.narrative}</dd></div>
        </dl> : <><p>Attribution declined; the system does not guess.</p><ul>{attribution?.declined.map((item) => <li key={item}>{item}</li>)}</ul></>}
        <p className="help-text">The platform proposes. The human decides.</p>
      </Panel>
      <Panel title="Human decision">
        {!interactive ? <EmptyState>This fixture is inspectable but read-only.</EmptyState> : <>
          <p className="help-text">Confirm only after reviewing evidence. The decision is stored in this local demo.</p>
          <form className="form-stack" onSubmit={decideAttribution}>
            {(['metric', 'log', 'trace'] as const).map((kind) => <label className="toggle-row" key={kind}>
              Evidence includes a {kind}<input type="checkbox" checked={evidenceChecked[kind]} onChange={(event) => setEvidenceChecked((current) => ({ ...current, [kind]: event.target.checked }))} />
            </label>)}
            <label>Reason for accepting attribution<textarea className="ui-textarea" value={reason} onChange={(event) => setReason(event.target.value)} required minLength={3} /></label>
            <Button type="submit" variant="primary" disabled={!canAttribute || isReadOnly || state.attributionConfirmed}>Confirm attribution</Button>
          </form>
        </>}
      </Panel>
      <Panel title="Safety chain">
        <div className="guard-list">{(incident.chain?.decisions ?? []).map((decision) => <div className="guard-row" key={decision.name}>
          <p>{decision.name}<small>{decision.text}</small></p><Chip tone={decision.allowed ? 'lime' : 'warn'}>{decision.allowed ? 'PASS' : 'HOLD'}</Chip>
        </div>)}</div>
      </Panel>
    </div>}

    {activeTab === 'evidence' && <Panel title="Evidence references"><div className="table-wrap"><table className="ui-table"><thead><tr><th>Kind</th><th>Record</th><th>Query</th></tr></thead><tbody>{attribution?.evidence.map((item) => <tr key={item.id}><td>{item.kind}</td><td className="mono">{item.id}</td><td className="mono">{item.query}</td></tr>)}</tbody></table></div></Panel>}

    {activeTab === 'plan' && <div className="content-grid grid-2">
      <Panel title="Proposed action · ACT-003"><p>Revert the connection pool limit through Git. No direct cluster write.</p>
        <div className="field-row"><dt>Target</dt><dd className="mono">{attribution?.object ?? 'DestinationRule/ledger-service'}</dd></div>
        <div className="field-row"><dt>Value</dt><dd className="mono">{attribution?.current ?? '20'} → {state.actionValue}</dd></div>
        <div className="field-row"><dt>Approval</dt><dd>{state.approval}{state.approvedBy && ` · ${state.approvedBy}`}</dd></div>
        <div className="row">
          <Button onClick={approve} disabled={!interactive || !canDecide || state.approval === 'approved' || isReadOnly}>Approve exact action</Button>
          <Button variant="primary" onClick={execute} disabled={!interactive || !canDecide || isReadOnly}>Run fixture action</Button>
        </div>
        {state.workerQueued && <div className="banner banner--warn">OUTBOX · execution is queued until the worker returns.</div>}
      </Panel>
      <Panel title="Git Saga"><div className="guard-list">{['Revert PR', 'Approval + CI', 'GitOps sync', 'Verify'].map((step, index) => <div className="guard-row" key={step}><p>{step}<small>{state.incidentStatus === 'VERIFYING' || state.incidentStatus === 'RESOLVED' ? 'Completed in fixture replay' : index === 0 ? 'Proposed · requires a human decision' : 'Not run'}</small></p><Chip tone={state.incidentStatus === 'VERIFYING' ? 'lime' : 'neutral'}>{state.incidentStatus === 'VERIFYING' ? 'DONE' : 'WAITING'}</Chip></div>)}</div></Panel>
    </div>}

    {activeTab === 'verify' && <Panel title="Verify recovery">
      <p>A completed action is not proof of recovery. A human records the post-action outcome.</p>
      <div className="row"><Button onClick={() => verify(true)} disabled={!interactive || !canDecide || status !== 'VERIFYING'}>Record recovered</Button><Button variant="danger" onClick={() => verify(false)} disabled={!interactive || !canDecide || status !== 'VERIFYING'}>Record not recovered</Button><Button variant="primary" onClick={closeIncident} disabled={!interactive || state.role !== 'sre' || !state.verified}>Close incident</Button></div>
      <p className="help-text">Current verification: {state.verificationResult || 'not recorded'}.</p>
    </Panel>}

    {activeTab === 'agent' && <Panel title="Agent trajectory"><p>The fixture agent reads metrics, logs, traces and config. Writes remain behind approval, autonomy and the kill switch.</p><p className="mono">Collect → Observe → Correlate → Attribute → Decide → Remediate → Verify → Learn</p><Chip tone="lime">R15 · R16</Chip></Panel>}
    {activeTab === 'history' && <Panel title="Incident history"><div className="timeline">{state.events.map((event, index) => <div className="timeline-item" key={`${event.time}-${index}`}><time>{event.time} BST</time><span className="timeline-dot" /><div className="timeline-copy"><strong>{event.type} · {event.actor}</strong><span>{event.note}</span></div></div>)}</div></Panel>}
  </>
}
