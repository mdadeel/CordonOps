import { useMutation, useQueryClient } from '@tanstack/react-query'
import { CheckCircle2, Zap } from 'lucide-react'
import { ingestAlerts, resolveAlertGroup } from '../api/client'
import { useAlertGroups } from '../api/queries'
import {
  Badge,
  Button,
  DataTable,
  EmptyState,
  ErrorState,
  LoadingState,
  MetricCard,
  Mono,
  PageHeader,
  Panel,
  SeverityBadge,
  Td,
  Th,
} from '../components/ui'
import { fmtLocal } from '../lib/format'
import { useActiveRole } from '../lib/role'
import type { AlertIngestItem } from '../types'

const SAMPLE_STORM: AlertIngestItem[] = [
  { source: 'prometheus', service: 'payments-api', title: 'High 5xx error rate', severity: 'SEV-2' },
  { source: 'loki', service: 'payments-api', title: 'High 5xx error rate', severity: 'SEV-1' },
  { source: 'datadog', service: 'payments-api', title: 'High 5xx error rate', severity: 'SEV-2' },
  { source: 'prometheus', service: 'payments-api', title: 'High 5xx error rate', severity: 'SEV-1' },
  { source: 'pagerduty', service: 'fx-rates-service', title: 'Latency p99 > 800ms', severity: 'SEV-2' },
  { source: 'prometheus', service: 'fx-rates-service', title: 'Latency p99 > 800ms', severity: 'SEV-3' },
]

export function Alerts() {
  const qc = useQueryClient()
  const { role } = useActiveRole()
  const { data, isLoading, isError, error, refetch } = useAlertGroups()

  const stormMutation = useMutation({
    mutationFn: () => ingestAlerts(SAMPLE_STORM, 300),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['alert-groups'] }),
  })

  const resolveMutation = useMutation({
    mutationFn: (groupId: string) => resolveAlertGroup(groupId, role === 'viewer' ? 'viewer' : 'operator'),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['alert-groups'] }),
  })

  if (isLoading) return <LoadingState>Loading correlated alerts…</LoadingState>
  if (isError) return <ErrorState message={(error as Error)?.message ?? 'Failed to load alert groups'} onRetry={() => refetch()} />

  const groups = data?.groups ?? []

  return (
    <div className="space-y-6">
      <PageHeader
        title="Alert Feed & Deduplication"
        subtitle="Keep-inspired multi-source alert correlation and noise reduction before agent escalation."
        actions={
          <Button
            variant="primary"
            onClick={() => stormMutation.mutate()}
            disabled={stormMutation.isPending}
          >
            <Zap className="h-3.5 w-3.5" />
            {stormMutation.isPending ? 'Ingesting storm…' : 'Simulate Alert Storm (6 alerts)'}
          </Button>
        }
      />

      <div className="grid gap-3 sm:grid-cols-4">
        <MetricCard label="Raw Alerts Ingested" value={String(data?.total_raw ?? 0)} sub="Across all sources" />
        <MetricCard label="Correlated Groups" value={String(data?.total_groups ?? 0)} sub="Unique fingerprints" />
        <MetricCard label="Duplicates Suppressed" value={String(data?.suppressed_count ?? 0)} sub="Prevented duplicate runs" />
        <MetricCard
          label="Noise Reduction"
          value={`${data?.noise_reduction_pct ?? 0}%`}
          sub="5m correlation window"
          tone={(data?.noise_reduction_pct ?? 0) > 0 ? 'green' : 'neutral'}
        />
      </div>

      <Panel
        title="Correlated Alert Groups"
        description="Alerts sharing a service, title, and label fingerprint within 5 minutes are grouped and deduplicated."
      >
        {groups.length === 0 ? (
          <EmptyState>
            No alert groups ingested yet. Click &ldquo;Simulate Alert Storm&rdquo; or POST to <Mono>/api/alerts/ingest</Mono>.
          </EmptyState>
        ) : (
          <DataTable caption="Correlated alert groups" minWidthClass="min-w-full" className="-m-4 text-xs">
            <thead>
              <tr>
                <Th>Severity</Th>
                <Th>Service &amp; Alert</Th>
                <Th>Sources</Th>
                <Th>Deduplication</Th>
                <Th>Last Seen</Th>
                <Th>Status</Th>
                <Th align="right">Action</Th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border/60">
              {groups.map((g) => (
                <tr key={g.group_id}>
                  <Td><SeverityBadge severity={g.severity} /></Td>
                  <Td>
                    <div className="font-medium text-ink">{g.title}</div>
                    <div className="text-[11px] text-muted">
                      <Mono>{g.service}</Mono> · <Mono>{g.fingerprint}</Mono>
                    </div>
                  </Td>
                  <Td>
                    <div className="flex flex-wrap gap-1">
                      {g.sources.map((src) => (
                        <Badge key={src} tone="sky">{src}</Badge>
                      ))}
                    </div>
                  </Td>
                  <Td>
                    <div className="flex items-center gap-1.5">
                      <Mono className="font-semibold text-ink">{g.count}x</Mono>
                      {g.suppressed_count > 0 && (
                        <Badge tone="green">-{g.suppressed_count} suppressed</Badge>
                      )}
                    </div>
                  </Td>
                  <Td className="text-muted whitespace-nowrap">{fmtLocal(g.last_seen)}</Td>
                  <Td>
                    <Badge tone={g.status === 'resolved' ? 'green' : 'red'}>
                      {g.status}
                    </Badge>
                  </Td>
                  <Td className="text-right">
                    {g.status === 'resolved' ? (
                      <span className="inline-flex items-center gap-1 text-[11px] text-emerald-700">
                        <CheckCircle2 className="h-3.5 w-3.5" /> Resolved
                      </span>
                    ) : (
                      <Button
                        variant="secondary"
                        disabled={role === 'viewer' || resolveMutation.isPending}
                        onClick={() => resolveMutation.mutate(g.group_id)}
                      >
                        Resolve
                      </Button>
                    )}
                  </Td>
                </tr>
              ))}
            </tbody>
          </DataTable>
        )}
      </Panel>
    </div>
  )
}
