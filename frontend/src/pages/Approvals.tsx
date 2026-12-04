import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { approveIncident } from '../api/client'
import { useApprovals } from '../api/queries'
import { useActiveRole } from '../lib/role'
import { Badge, Button, EmptyState, Td, Th } from '../components/ui'
import { fmtOptionalLocal, fmtUtc } from '../lib/format'
import { guardLabel } from '../lib/labels'
import type { Approval } from '../types'

function canApproveFromQueue(approval: Approval): boolean {
  if (approval.synthetic || !approval.incidentId || approval.approvalGranted) return false
  return approval.chain.guard === null || approval.chain.guard === 'approval' || approval.chain.guard === 'autonomy_level'
}

export function Approvals() {
  const qc = useQueryClient()
  const { role } = useActiveRole()
  const { data, isPending, isError } = useApprovals()
  const [actionError, setActionError] = useState<string | null>(null)

  const approveMut = useMutation({
    mutationFn: (incidentId: string) => approveIncident(incidentId, role),
    onSuccess: () => {
      setActionError(null)
      void qc.invalidateQueries({ queryKey: ['approvals'] })
      void qc.invalidateQueries({ queryKey: ['incidents'] })
      void qc.invalidateQueries({ queryKey: ['audit-logs'] })
    },
    onError: (err) => {
      setActionError(err instanceof Error ? err.message : String(err))
    },
  })

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-semibold tracking-tight text-slate-900">Approvals</h1>
        <p className="text-sm text-slate-500">
          Actions held for operator approval or refused by the safety chain.
        </p>
      </div>

      {actionError && (
        <div role="alert" className="rounded-md border border-red-300 bg-red-50 px-3 py-2 text-xs text-red-900">
          Approval failed: {actionError}
        </div>
      )}

      <div className="rounded-md border border-slate-200 bg-white">
        {isPending && <EmptyState>Loading approvals…</EmptyState>}
        {isError && <EmptyState>Approvals could not be loaded.</EmptyState>}
        {data && data.length === 0 && <EmptyState>Nothing is waiting for approval.</EmptyState>}
        {data && data.length > 0 && (
          <ul className="divide-y divide-slate-100 md:hidden" aria-label="Held and refused actions">
            {data.map((approval) => {
              const approvable = canApproveFromQueue(approval)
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
                        disabled={approveMut.isPending}
                        onClick={() => approveMut.mutate(approval.incidentId!)}
                      >
                        Approve
                      </Button>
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
                    {approval.retryAt ? (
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
                        <a href={`#/incidents/${approval.incidentId}`} className="font-mono text-sky-800 underline-offset-2 hover:underline">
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
          <div className="hidden overflow-x-auto md:block">
            <table className="min-w-[44rem] w-full divide-y divide-slate-200">
              <caption className="sr-only">Held and refused actions with the guard that stopped them</caption>
              <thead className="bg-slate-50">
                <tr>
                  <Th>Action</Th>
                  <Th>Gate / Guard</Th>
                  <Th>Reason</Th>
                  <Th>Next step</Th>
                  <Th>Incident</Th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {data.map((approval) => {
                  const approvable = canApproveFromQueue(approval)
                  return (
                    <tr key={approval.id}>
                      <Td>
                        <div className="font-medium text-slate-900">{approval.action}</div>
                        <div className="font-mono text-xs text-slate-500">{approval.target}</div>
                        <div className="mt-1 flex flex-wrap gap-1">
                          {approval.synthetic && <Badge tone="amber">Synthetic scenario</Badge>}
                          {approval.approvalGranted && <Badge tone="green">Approved</Badge>}
                        </div>
                      </Td>
                      <Td>
                        <div>{guardLabel(approval.chain.guard)}</div>
                        <div className="font-mono text-xs text-slate-500">{approval.chain.code}</div>
                      </Td>
                      <Td className="max-w-md text-slate-700">{approval.chain.text}</Td>
                      <Td>
                        {approvable && approval.incidentId ? (
                          <Button
                            size="sm"
                            disabled={approveMut.isPending}
                            onClick={() => approveMut.mutate(approval.incidentId!)}
                          >
                            Approve
                          </Button>
                        ) : approval.retryAt ? (
                          <span title={fmtUtc(approval.retryAt)}>Retry after {fmtOptionalLocal(approval.retryAt)}</span>
                        ) : (
                          <span className="text-slate-700">Escalate to owner</span>
                        )}
                      </Td>
                      <Td>
                        {approval.incidentId ? (
                          <a href={`#/incidents/${approval.incidentId}`} className="font-mono text-[0.8125rem] text-sky-800 underline-offset-2 hover:underline">
                            {approval.incidentId}
                          </a>
                        ) : (
                          <span className="text-slate-500">—</span>
                        )}
                      </Td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  )
}
