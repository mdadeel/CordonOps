import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useEffect, useRef, useState } from 'react'
import { ApiError, approveIncident } from '../api/client'
import { useApprovals } from '../api/queries'
import { useActiveRole } from '../lib/role'
import {
  Badge,
  Button,
  DataTable,
  EmptyState,
  ErrorState,
  LoadingState,
  Mono,
  PageHeader,
  Td,
  Th,
} from '../components/ui'
import { fmtOptionalLocal, fmtUtc } from '../lib/format'
import { guardLabel } from '../lib/labels'
import type { Approval } from '../types'

function canApproveFromQueue(approval: Approval): boolean {
  if (approval.synthetic || approval.guardrailBlock?.blocked || !approval.incidentId || approval.approvalGranted) return false
  return approval.chain.guard === null || approval.chain.guard === 'approval' || approval.chain.guard === 'autonomy_level'
}

function ApprovalDecision({ approval, pending, disabled, onApprove }: { approval: Approval; pending: boolean; disabled: boolean; onApprove: (id: string) => void }) {
  const { incidentId, approvalGranted, retryAt } = approval
  if (approval.guardrailBlock?.blocked) return <span>Review the guardrail block</span>
  if (approvalGranted && incidentId) {
    return <a className="inline-flex min-h-11 items-center font-semibold text-accent hover:underline" href={`#/incidents/${encodeURIComponent(incidentId)}`}>Open incident to execute</a>
  }
  if (canApproveFromQueue(approval) && incidentId) {
    return <Button className="min-h-11" disabled={disabled} onClick={() => onApprove(incidentId)}>{pending ? 'Approving…' : 'Approve'}</Button>
  }
  if (retryAt) return <span title={fmtUtc(retryAt)}>Retry after {fmtOptionalLocal(retryAt)}</span>
  return <span>{approvalGranted ? 'No incident linked' : approval.synthetic ? 'Review the demo result' : 'Escalate to owner'}</span>
}

function ApprovalTarget({ approval }: { approval: Approval }) {
  return (
    <div className="min-w-0 space-y-1">
      <p className="font-semibold text-ink">{approval.action.replaceAll('_', ' ')}</p>
      <p className="wrap-anywhere text-sm text-ink/80"><Mono>{approval.target}</Mono></p>
      {approval.incidentId && (
        <a href={`#/incidents/${encodeURIComponent(approval.incidentId)}`} className="inline-block py-1 text-sm text-accent underline-offset-2 hover:underline"><Mono>{approval.incidentId}</Mono></a>
      )}
    </div>
  )
}

function ApprovalReason({ approval }: { approval: Approval }) {
  const ready = canApproveFromQueue(approval)
  const blocked = approval.guardrailBlock?.blocked
  return (
    <div className="space-y-1.5">
      <div className="flex flex-wrap gap-1.5">
        <Badge tone={approval.approvalGranted && !blocked ? 'green' : ready ? 'blue' : 'amber'}>
          {blocked ? 'Blocked' : approval.approvalGranted ? 'Approved' : ready ? 'Ready for decision' : approval.retryAt ? 'Held for retry' : 'Blocked'}
        </Badge>
        {approval.synthetic && <Badge tone="neutral">Synthetic scenario</Badge>}
      </div>
      {approval.guardrailBlock?.blocked ? (
        <>
          <p className="text-sm text-ink/80">{approval.guardrailBlock.reason_text}</p>
          <p className="wrap-anywhere text-xs text-muted">Guardrail · <Mono>{approval.guardrailBlock.reason_code}</Mono></p>
        </>
      ) : (
        <>
          <p className="text-sm text-ink/80">{approval.chain.text}</p>
          <p className="wrap-anywhere text-xs text-muted">{guardLabel(approval.chain.guard)} · <Mono>{approval.chain.code}</Mono></p>
        </>
      )}
    </div>
  )
}

export function Approvals() {
  const qc = useQueryClient()
  const { role } = useActiveRole()
  const { data, isPending, isError, error, refetch } = useApprovals()
  const [actionError, setActionError] = useState<string | null>(null)
  const [approvedIncidentId, setApprovedIncidentId] = useState<string | null>(null)
  const approveOpenerRef = useRef<Element | null>(null)
  const successLinkRef = useRef<HTMLAnchorElement>(null)
  const queueHeadingRef = useRef<HTMLHeadingElement>(null)

  useEffect(() => {
    if (approvedIncidentId && (document.activeElement === document.body || document.activeElement === approveOpenerRef.current)) {
      successLinkRef.current?.focus()
    }
  }, [approvedIncidentId])

  const approveMut = useMutation({
    mutationFn: (incidentId: string) => approveIncident(incidentId, role),
    onMutate: () => {
      approveOpenerRef.current = document.activeElement
      setActionError(null)
      setApprovedIncidentId(null)
    },
    onSuccess: (_data, incidentId) => {
      setActionError(null)
      setApprovedIncidentId(incidentId)
      void qc.invalidateQueries({ queryKey: ['approvals'] })
      void qc.invalidateQueries({ queryKey: ['incidents'] })
      void qc.invalidateQueries({ queryKey: ['sample'] })
      void qc.invalidateQueries({ queryKey: ['incident', incidentId] })
      void qc.invalidateQueries({ queryKey: ['audit-logs'] })
    },
    onError: (err, incidentId) => {
      setActionError(err instanceof ApiError && err.code ? `${err.code}: ${err.message}` : err instanceof Error ? err.message : String(err))
      if (err instanceof ApiError && (err.status === 404 || err.status === 409)) {
        void qc.invalidateQueries({ queryKey: ['incident', incidentId] })
        void qc.invalidateQueries({ queryKey: ['incidents'] })
        void qc.invalidateQueries({ queryKey: ['approvals'] })
        void qc.invalidateQueries({ queryKey: ['sample'] })
        void qc.invalidateQueries({ queryKey: ['audit-logs'] })
      }
    },
  })

  return (
    <div className="space-y-4">
      <PageHeader
        title="Approvals"
        subtitle="Review the proposed change, why it is waiting, and what you can do next."
      />

      {role === 'viewer' && <p className="text-sm text-muted">Observers can review decisions but cannot approve changes.</p>}
      {actionError && (
        <div role="alert" className="rounded-md border border-red-300 bg-red-50 px-3 py-2 text-xs text-red-900">
          Approval failed: {actionError}
        </div>
      )}

      {approvedIncidentId && (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-emerald-300 bg-emerald-50 px-3 py-2 text-xs text-emerald-900"
        >
          <span>
            Approved <Mono className="font-semibold">{approvedIncidentId}</Mono>. Open the incident to execute remediation.
          </span>
          <div className="flex items-center gap-2">
            <a
              href={`#/incidents/${encodeURIComponent(approvedIncidentId)}`}
              ref={successLinkRef}
              className="rounded border border-emerald-400 bg-white px-2.5 py-1 font-medium text-emerald-900 hover:bg-emerald-100"
            >
              Open incident →
            </a>
            <button
              type="button"
              onClick={() => { setApprovedIncidentId(null); queueHeadingRef.current?.focus() }}
              className="rounded px-2 py-1 text-emerald-800 hover:bg-emerald-100"
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      <section aria-labelledby="approval-queue" className="overflow-hidden rounded-xl border border-border bg-card">
        <header className="border-b border-border px-4 py-3">
          <h2 id="approval-queue" ref={queueHeadingRef} tabIndex={-1} className="text-base font-semibold text-ink">Decision queue</h2>
          <p className="text-sm text-muted">Approval records a decision. Execution happens on the incident page.</p>
        </header>
        {isPending && <LoadingState>Loading approvals…</LoadingState>}
        {isError && (
          <div className="p-4">
            <ErrorState
              title="Approvals could not be loaded"
              message={error instanceof Error ? error.message : undefined}
              onRetry={() => void refetch()}
            />
          </div>
        )}
        {data && data.length === 0 && <EmptyState>Nothing is waiting for approval.</EmptyState>}
        {data && data.length > 0 && (
          <ul className="divide-y divide-border lg:hidden" aria-label="Remediation decisions">
            {data.map((approval) => (
              <li key={approval.id} className="space-y-3 p-4">
                <ApprovalTarget approval={approval} />
                <ApprovalReason approval={approval} />
                <div className="border-t border-border pt-2 text-sm text-ink/80">
                  <ApprovalDecision approval={approval} pending={approveMut.isPending && approveMut.variables === approval.incidentId} disabled={approveMut.isPending || role === 'viewer'} onApprove={approveMut.mutate} />
                </div>
              </li>
            ))}
          </ul>
        )}
        {data && data.length > 0 && (
          <DataTable caption="Remediation decisions by target and safety gate" className="hidden lg:block">
            <thead>
              <tr>
                <Th>Proposed change</Th>
                <Th>Decision and reason</Th>
                <Th>Next step</Th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border/70">
              {data.map((approval) => (
                <tr key={approval.id} className="hover:bg-secondary focus-within:bg-secondary">
                  <Td className="w-1/3 align-top"><ApprovalTarget approval={approval} /></Td>
                  <Td className="align-top"><ApprovalReason approval={approval} /></Td>
                  <Td className="align-top"><ApprovalDecision approval={approval} pending={approveMut.isPending && approveMut.variables === approval.incidentId} disabled={approveMut.isPending || role === 'viewer'} onApprove={approveMut.mutate} /></Td>
                </tr>
              ))}
            </tbody>
          </DataTable>
        )}
      </section>
    </div>
  )
}
