import { useApprovals } from '@/api/queries'
import { useConsole } from '@/state/useConsole'
import { Button, Chip, EmptyState, PageHeader, Panel } from '@/shared/ui'
import { guardLabel } from '@/domain/labels'
import { fmtOptionalLocal } from '@/shared/lib/format'

export function ApprovalsPage() {
  const { data, isPending, isError } = useApprovals()
  const { state, update, record, notify } = useConsole()

  function decide(approved: boolean) {
    if (!['sre', 'platform'].includes(state.role)) return notify('Only SRE on call or Platform engineer can decide this approval.')
    if (!state.telemetryA && !state.telemetryB) return notify('Both telemetry paths are down; writes are disabled.')
    update({ approval: approved ? 'approved' : 'rejected', approvedBy: approved ? state.role : '' })
    record(approved ? 'APPROVED' : 'REJECTED', `ACT-003 ${approved ? 'approved' : 'rejected'} by ${state.role}.`)
    notify(approved ? 'Exact action approved.' : 'Action rejected.')
  }

  return <>
    <PageHeader eyebrow="Operate · Approvals" title="Which action needs your approval?" lead="The guard that held a change stays visible, with its reason and retry time." />
    {isPending && <Panel><EmptyState>Loading approvals…</EmptyState></Panel>}
    {isError && <Panel><EmptyState>Approvals could not be loaded.</EmptyState></Panel>}
    {data?.map((approval) => <Panel key={approval.id} title={`${approval.id} · ${approval.action}`}>
      <div className="content-grid grid-2">
        <div><p className="mono">{approval.target}</p><p>{approval.chain.text}</p></div>
        <dl><div className="field-row"><dt>Guard</dt><dd>{guardLabel(approval.chain.guard)}</dd></div>
          <div className="field-row"><dt>Code</dt><dd className="mono">{approval.chain.code}</dd></div>
          <div className="field-row"><dt>Retry after</dt><dd>{fmtOptionalLocal(approval.retryAt)}</dd></div>
          <div className="field-row"><dt>Incident</dt><dd>{approval.incidentId ?? '—'}</dd></div>
        </dl>
      </div>
      <div className="row"><Chip tone="warn">HELD BY SAFETY CHAIN</Chip>{approval.synthetic && <Chip tone="warn">SYNTHETIC SCENARIO</Chip>}
        {approval.incidentId && <a className="ui-button" href={`#/incidents/${approval.incidentId}?tab=plan`}>Open incident</a>}</div>
    </Panel>)}
    {state.approval === 'pending' && <Panel title="ACT-003 · Revert proposed config">
      <p>One DestinationRule · ledger-service · maxConnections {state.actionValue}.</p>
      <div className="row"><Button onClick={() => decide(true)} variant="primary">Approve exact action</Button><Button onClick={() => decide(false)} variant="danger">Reject action</Button></div>
    </Panel>}
    {!isPending && !isError && !data?.length && state.approval !== 'pending' && <Panel><EmptyState>Nothing is waiting for approval.</EmptyState></Panel>}
  </>
}
