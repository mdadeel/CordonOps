import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { approveIncident } from '../api/client'
import { useApprovals } from '../api/queries'
import { useActiveRole } from '../lib/role'
import {
  Badge,
  Button,
  DataTable,
  EmptyState,
  ErrorState,
  LoadingState,
  PageHeader,
  Td,
  Th,
} from '../components/ui'
import { fmtOptionalLocal, fmtUtc } from '../lib/format'
import { guardLabel } from '../lib/labels'
import { navigate } from '../lib/route'
import type { Approval } from '../types'

function canApproveFromQueue(approval: Approval): boolean {
  if (approval.synthetic || !approval.incidentId || approval.approvalGranted) return false
  return approval.chain.guard === null || approval.chain.guard === 'approval' || approval.chain.guard === 'autonomy_level'
}

export function Approvals() {
  const qc = useQueryClient()
  const { role } = useActiveRole()
  const { data, isPending, isError, error, refetch } = useApprovals()
  const [actionError, setActionError] = useState<string | null>(null)
  const [approvedIncidentId, setApprovedIncidentId] = useState<string | null>(null)

  const approveMut = useMutation({
    mutationFn: (incidentId: string) => approveIncident(incidentId, role),
    onSuccess: (_data, incidentId) => {
      setActionError(null)
      setApprovedIncidentId(incidentId)
      void qc.invalidateQueries({ queryKey: ['approvals'] })
      void qc.invalidateQueries({ queryKey: ['incidents'] })
      void qc.invalidateQueries({ queryKey: ['sample'] })
      void qc.invalidateQueries({ queryKey: ['incident', incidentId] })
      void qc.invalidateQueries({ queryKey: ['audit-logs'] })
    },
    onError: (err) => {
      setActionError(err instanceof Error ? err.message : String(err))
    },
  })

  return (
    <div className="space-y-4">
      <PageHeader
        title="Approvals"
        subtitle="Actions held for operator approval or refused by the safety chain."
      />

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
            Approved <span className="font-mono font-semibold">{approvedIncidentId}</span>. Open the incident to execute remediation.
          </span>
          <div className="flex items-center gap-2">
            <a
              href={`#/incidents/${encodeURIComponent(approvedIncidentId)}`}
              onClick={(e) => {
                e.preventDefault()
                navigate(`/incidents/${encodeURIComponent(approvedIncidentId)}`)
              }}
              className="rounded border border-emerald-400 bg-white px-2.5 py-1 font-medium text-emerald-900 hover:bg-emerald-100"
            >
              Open incident →
            </a>
            <button
              type="button"
              onClick={() => setApprovedIncidentId(null)}
              className="rounded px-2 py-1 text-emerald-800 hover:bg-emerald-100"
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      <div className="rounded-lg border border-[#E2E8F0] bg-white">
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
          <ul className="divide-y divide-[#E2E8F0] md:hidden" aria-label="Held and refused actions">
            {data.map((approval) => {
              const approvable = canApproveFromQueue(approval)
              const rowPending = approveMut.isPending && approveMut.variables === approval.incidentId
              return (
                <li key={approval.id} className="space-y-2 p-4">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className="font-medium text-slate-900">{approval.action}</p>
                      <p className="break-all font-mono text-xs text-slate-500">{approval.target}</p>
                    </div>
                    {approvable && approval.incidentId && (
                      <Button
                        size="sm"
                        disabled={rowPending}
                        onClick={() => approveMut.mutate(approval.incidentId!)}
                      >
                        {rowPending ? 'Approving…' : 'Approve'}
                      </Button>
                    )}
                    {approval.approvalGranted && approval.incidentId && (
                      <a
                        href={`#/incidents/${encodeURIComponent(approval.incidentId)}`}
                        onClick={(e) => {
                          e.preventDefault()
                          navigate(`/incidents/${encodeURIComponent(approval.incidentId!)}`)
                        }}
                        className="shrink-0 rounded border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-800 hover:bg-slate-50"
                      >
                        Open incident →
                      </a>
                    )}
                  </div>
                  {approval.synthetic && <Badge tone="amber">Synthetic scenario</Badge>}
                  {approval.approvalGranted && <Badge tone="green">Approved</Badge>}
                  <p className="text-sm text-slate-700">
                    <span className="font-medium text-slate-900">{guardLabel(approval.chain.guard)}</span>{' '}
                    <span className="font-mono text-xs text-slate-500">{approval.chain.code}</span>
                  </p>
                  <p className="text-sm text-slate-700">{approval.chain.text}</p>
                  <p className="text-xs text-slate-500">
                    {approval.approvalGranted ? (
                      'Approved — open incident to Execute'
                    ) : approval.retryAt ? (
                      <>
                        Retry after <span title={fmtUtc(approval.retryAt)}>{fmtOptionalLocal(approval.retryAt)}</span>
                      </>
                    ) : approvable ? (
                      'Ready for operator decision'
                    ) : (
                      'Escalate to owner'
                    )}
                    {approval.incidentId && (
                      <>
                        {' · '}
                        <a href={`#/incidents/${encodeURIComponent(approval.incidentId)}`} className="font-mono text-sky-800 underline-offset-2 hover:underline">
                          {approval.incidentId}
                        </a>
                      </>
                    )}
                  </p>
                </li>
              )
            })}
          </ul>
        )}
        {data && data.length > 0 && (
          <DataTable
            caption="Held and refused actions with the guard that stopped them"
            className="hidden md:block"
          >
            <thead>
              <tr>
                <Th>Action</Th>
                <Th>Gate / Guard</Th>
                <Th>Reason</Th>
                <Th>Next step</Th>
                <Th>Incident</Th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E2E8F0]/70">
              {data.map((approval) => {
                const approvable = canApproveFromQueue(approval)
                const rowPending = approveMut.isPending && approveMut.variables === approval.incidentId
                return (
                  <tr key={approval.id} className="hover:bg-[#F8FAFC]">
                    <Td>
                      <div className="font-medium text-[#172033]">{approval.action}</div>
                      <div className="font-mono text-xs text-[#64748B]">{approval.target}</div>
                      <div className="mt-1 flex flex-wrap gap-1">
                        {approval.synthetic && <Badge tone="amber">Synthetic scenario</Badge>}
                        {approval.approvalGranted && <Badge tone="green">Approved</Badge>}
                      </div>
                    </Td>
                    <Td>
                      <div>{guardLabel(approval.chain.guard)}</div>
                      <div className="font-mono text-xs text-[#64748B]">{approval.chain.code}</div>
                    </Td>
                    <Td className="max-w-md text-[#475569]">{approval.chain.text}</Td>
                    <Td>
                      {approvable && approval.incidentId ? (
                        <Button
                          size="sm"
                          disabled={rowPending}
                          onClick={() => approveMut.mutate(approval.incidentId!)}
                        >
                          {rowPending ? 'Approving…' : 'Approve'}
                        </Button>
                      ) : approval.approvalGranted ? (
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-xs text-emerald-800">Approved — open incident to Execute</span>
                          {approval.incidentId && (
                            <a
                              href={`#/incidents/${encodeURIComponent(approval.incidentId)}`}
                              onClick={(e) => {
                                e.preventDefault()
                                navigate(`/incidents/${encodeURIComponent(approval.incidentId!)}`)
                              }}
                              className="rounded border border-[#E2E8F0] bg-white px-2 py-1 text-xs font-medium text-[#172033] hover:bg-[#F8FAFC]"
                            >
                              Open incident →
                            </a>
                          )}
                        </div>
                      ) : approval.retryAt ? (
                        <span title={fmtUtc(approval.retryAt)}>Retry after {fmtOptionalLocal(approval.retryAt)}</span>
                      ) : (
                        <span className="text-[#64748B]">Escalate to owner</span>
                      )}
                    </Td>
                    <Td>
                      {approval.incidentId ? (
                        <a href={`#/incidents/${encodeURIComponent(approval.incidentId)}`} className="font-mono text-[0.8125rem] text-[#2563EB] underline-offset-2 hover:underline">
                          {approval.incidentId}
                        </a>
                      ) : (
                        <span className="text-[#64748B]">—</span>
                      )}
                    </Td>
                  </tr>
                )
              })}
            </tbody>
          </DataTable>
        )}
      </div>
    </div>
  )
}
