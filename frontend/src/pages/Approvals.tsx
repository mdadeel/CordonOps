import { useApprovals } from '../api/queries'
import { Badge, EmptyState, Td, Th } from '../components/ui'
import { fmtOptionalLocal, fmtUtc } from '../lib/format'
import { guardLabel } from '../lib/labels'

export function Approvals() {
  const { data, isPending, isError } = useApprovals()

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-semibold tracking-tight text-slate-900">Approvals</h1>
        <p className="text-sm text-slate-500">
          Actions the safety chain has held or refused. The console shows the refusing guard and the reason.
        </p>
      </div>

      <div className="rounded-md border border-slate-200 bg-white">
        {isPending && <EmptyState>Loading approvals…</EmptyState>}
        {isError && <EmptyState>Approvals could not be loaded.</EmptyState>}
        {data && data.length === 0 && <EmptyState>Nothing is waiting for approval.</EmptyState>}
        {data && data.length > 0 && (
          <ul className="divide-y divide-slate-100 md:hidden" aria-label="Held and refused actions">
            {data.map((approval) => (
              <li key={approval.id} className="space-y-2 p-4">
                <div>
                  <p className="font-medium text-slate-900">{approval.action}</p>
                  <p className="break-all font-mono text-xs text-slate-500">{approval.target}</p>
                </div>
                {approval.synthetic && <Badge tone="amber">Synthetic scenario</Badge>}
                <p className="text-sm text-slate-700">
                  <span className="font-medium text-slate-900">{guardLabel(approval.chain.guard)}</span>{' '}
                  <span className="font-mono text-xs text-slate-500">{approval.chain.code}</span>
                </p>
                <p className="text-sm text-slate-700">{approval.chain.text}</p>
                <p className="text-xs text-slate-500">
                  Retry after{' '}
                  {approval.retryAt ? (
                    <span title={fmtUtc(approval.retryAt)}>{fmtOptionalLocal(approval.retryAt)}</span>
                  ) : (
                    'escalate to owner'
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
            ))}
          </ul>
        )}
        {data && data.length > 0 && (
          <div className="hidden overflow-x-auto md:block">
          <table className="min-w-[44rem] w-full divide-y divide-slate-200">
            <caption className="sr-only">Held and refused actions with the guard that stopped them</caption>
            <thead className="bg-slate-50">
              <tr>
                <Th>Action</Th>
                <Th>Blocked by</Th>
                <Th>Reason</Th>
                <Th>Retry after</Th>
                <Th>Incident</Th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {data.map((approval) => (
                <tr key={approval.id}>
                  <Td>
                    <div className="font-medium text-slate-900">{approval.action}</div>
                    <div className="font-mono text-xs text-slate-500">{approval.target}</div>
                    {approval.synthetic && (
                      <div className="mt-1">
                        <Badge tone="amber">Synthetic scenario</Badge>
                      </div>
                    )}
                  </Td>
                  <Td>
                    <div>{guardLabel(approval.chain.guard)}</div>
                    <div className="font-mono text-xs text-slate-500">{approval.chain.code}</div>
                  </Td>
                  <Td className="max-w-md text-slate-700">{approval.chain.text}</Td>
                  <Td>
                    {approval.retryAt ? (
                      <span title={fmtUtc(approval.retryAt)}>{fmtOptionalLocal(approval.retryAt)}</span>
                    ) : (
                      <span className="text-slate-700">Escalate to owner</span>
                    )}
                  </Td>
                  <Td>
                    {approval.incidentId ? (
                      <a href={`#/incidents/${approval.incidentId}`} className="font-mono text-[0.8125rem] underline-offset-2 hover:underline">
                        {approval.incidentId}
                      </a>
                    ) : (
                      <span className="text-slate-500">—</span>
                    )}
                  </Td>
                </tr>
              ))}
            </tbody>
          </table>
          </div>
        )}
      </div>
    </div>
  )
}
