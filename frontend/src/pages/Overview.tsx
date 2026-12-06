import { Copy, Download, ExternalLink, GitBranch } from 'lucide-react'
import { useMemo, useState } from 'react'
import { useAlertGroups, useApprovals, useIncidents, useSample, useSloConfig } from '../api/queries'
import { ActionMenu, FilterSelect } from '../components/ActionMenu'
import {
  AiPatternSpotlightCard,
  BurnWaterfallCard,
  DotDistributionChart,
  NeedsYouCard,
  SloHeroCard,
} from '../components/MarginWidgets'
import {
  Button,
  DataTable,
  ErrorState,
  LoadingState,
  Mono,
  PageHeader,
  Panel,
  SeverityBadge,
  StatusBadge,
  Td,
  Th,
} from '../components/ui'
import { fmtBurn, fmtPct } from '../lib/format'
import { navigate } from '../lib/route'

export function Overview() {
  const [selectedService, setSelectedService] = useState<string>('ALL')
  const { data: incidents, isLoading, isError, error, refetch } = useIncidents()
  const { data: sample } = useSample()
  const { data: approvals } = useApprovals()
  const { data: sloConfig } = useSloConfig()
  const { data: alertGroups } = useAlertGroups()

  const list = useMemo(() => incidents ?? sample?.incidents ?? [], [incidents, sample])

  const filtered = useMemo(() => {
    if (selectedService === 'ALL') return list
    return list.filter((i) =>
      `${i.title} ${i.indicator?.blast ?? ''} ${i.attribution?.object ?? ''}`
        .toLowerCase()
        .includes(selectedService.toLowerCase()),
    )
  }, [list, selectedService])

  const sortedByBurn = useMemo(
    () => [...filtered].sort((a, b) => (b.indicator?.burn ?? 0) - (a.indicator?.burn ?? 0)),
    [filtered],
  )

  if (isLoading) return <LoadingState>Loading reliability overview…</LoadingState>
  if (isError) return <ErrorState message={(error as Error)?.message ?? 'Failed to load overview'} onRetry={() => refetch()} />

  const firstSlo = sloConfig?.services ? Object.values(sloConfig.services)[0] : undefined
  const objective = firstSlo?.objective ?? sample?.objective ?? 0.999
  const maxBurn = Math.max(1, ...sortedByBurn.map((i) => i.indicator?.burn ?? 0))

  const handleExport = () => {
    const blob = new Blob([JSON.stringify({ objective, incidents: sortedByBurn }, null, 2)], {
      type: 'application/json',
    })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = 'cordonops-overview.json'
    a.click()
    URL.revokeObjectURL(url)
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Overview"
        subtitle="Reliability posture, burn-rate waterfall, and operator attention queue."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <FilterSelect
              ariaLabel="Filter by service"
              value={selectedService}
              onChange={setSelectedService}
              options={[
                { value: 'ALL', label: 'All services' },
                ...Object.keys(sloConfig?.services ?? {}).map((svc) => ({ value: svc, label: svc })),
              ]}
            />
            <Button variant="secondary" onClick={handleExport}>
              <Download className="h-3.5 w-3.5" />
              Export
            </Button>
          </div>
        }
      />

      {/* Top Bento Grid */}
      <div className="grid gap-4 lg:grid-cols-3">
        <SloHeroCard objective={objective} incidents={filtered} />
        <BurnWaterfallCard objective={objective} incidents={filtered} />
        <AiPatternSpotlightCard incidents={filtered} />
      </div>

      {/* Middle Bento Grid */}
      <div className="grid gap-4 lg:grid-cols-3">
        <div className="lg:col-span-2">
          <DotDistributionChart incidents={filtered} />
        </div>
        <NeedsYouCard
          incidents={filtered}
          approvals={approvals ?? sample?.approvals ?? []}
          alertGroups={alertGroups?.groups ?? []}
        />
      </div>

      {/* Highest Burn First Table */}
      <Panel title="Highest burn first" description="Click any incident row to open full root-cause attribution and remediation controls.">
        <DataTable caption="Incidents sorted by burn rate" minWidthClass="min-w-full" className="-m-4 text-xs">
          <thead>
            <tr>
              <Th>Incident</Th>
              <Th>Severity</Th>
              <Th>Burn Rate</Th>
              <Th>UV Error</Th>
              <Th>Attributed Cause</Th>
              <Th>Status</Th>
              <Th align="right">Actions</Th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border/60">
            {sortedByBurn.map((inc) => {
              const barPct = Math.max(8, Math.round(((inc.indicator?.burn ?? 0) / maxBurn) * 100))
              return (
                <tr
                  key={inc.id}
                  onClick={() => navigate(`/incidents/${encodeURIComponent(inc.id)}`)}
                  className="cursor-pointer transition-all hover:bg-white hover:shadow-xs"
                >
                  <Td>
                    <div className="font-semibold text-ink">{inc.title}</div>
                    <Mono className="text-[11px] text-muted">{inc.id}</Mono>
                  </Td>
                  <Td><SeverityBadge severity={inc.severity} /></Td>
                  <Td>
                    <div className="flex items-center gap-2">
                      <Mono className="w-12 font-semibold text-ink">{fmtBurn(inc.indicator.burn)}</Mono>
                      <div className="h-1.5 w-16 overflow-hidden rounded-full bg-secondary">
                        <div
                          className={`h-full rounded-full ${
                            inc.indicator.burn >= 14
                              ? 'bg-rose-500'
                              : inc.indicator.burn >= 6
                                ? 'bg-amber-500'
                                : 'bg-sky-500'
                          }`}
                          style={{ width: `${barPct}%` }}
                        />
                      </div>
                    </div>
                  </Td>
                  <Td className="font-mono text-ink/80">{fmtPct(inc.indicator.uvErrorRate)}</Td>
                  <Td className="max-w-xs truncate text-muted">
                    {inc.attribution?.object ?? inc.indicator?.blast ?? '—'}
                  </Td>
                  <Td><StatusBadge status={inc.status} /></Td>
                  <Td align="right">
                    <ActionMenu
                      label={`Actions for ${inc.id}`}
                      items={[
                        {
                          label: 'Inspect incident',
                          icon: <ExternalLink className="h-3.5 w-3.5" />,
                          onClick: () => navigate(`/incidents/${encodeURIComponent(inc.id)}`),
                        },
                        {
                          label: 'View service topology',
                          icon: <GitBranch className="h-3.5 w-3.5" />,
                          onClick: () => navigate('/topology'),
                        },
                        {
                          label: 'Copy incident ID',
                          icon: <Copy className="h-3.5 w-3.5" />,
                          onClick: () => {
                            void navigator.clipboard?.writeText(inc.id)
                          },
                        },
                      ]}
                    />
                  </Td>
                </tr>
              )
            })}
          </tbody>
        </DataTable>
      </Panel>
    </div>
  )
}
