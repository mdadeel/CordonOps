import { useMutation } from '@tanstack/react-query'
import { AlertTriangle, ArrowRight, CheckCircle2, GitBranch, Layers, Shield, Stethoscope, Users } from 'lucide-react'
import { useMemo, useState } from 'react'
import { runReadonlyDiagnostics } from '../api/client'
import { navigate } from '../lib/route'
import type { Incident, ServiceEntry, SloConfig } from '../types'
import { Badge, Button, EmptyState, Mono, SeverityBadge, StatusBadge } from './ui'

interface NodePos {
  service: ServiceEntry
  col: number
  row: number
  x: number
  y: number
}

const NODE_W = 200
const NODE_H = 74
const COL_GAP = 84
const ROW_GAP = 24
const PAD_X = 24
const PAD_Y = 24

function matchesService(incident: Incident, serviceId: string): boolean {
  const hay = `${incident.title} ${incident.indicator?.blast ?? ''} ${incident.attribution?.object ?? ''}`.toLowerCase()
  return hay.includes(serviceId.toLowerCase())
}

function collectReachable(start: string, adjacency: Map<string, string[]>): Set<string> {
  const visited = new Set<string>()
  const queue = [...(adjacency.get(start) ?? [])]
  while (queue.length > 0) {
    const next = queue.shift()!
    if (visited.has(next)) continue
    visited.add(next)
    for (const neighbor of adjacency.get(next) ?? []) {
      if (!visited.has(neighbor)) queue.push(neighbor)
    }
  }
  return visited
}

export function ServiceTopology({
  services,
  incidents,
  sloConfig,
}: {
  services: ServiceEntry[]
  incidents: Incident[]
  sloConfig?: SloConfig
}) {
  const [selectedId, setSelectedId] = useState<string | null>(services[0]?.id ?? null)
  const diagMutation = useMutation({
    mutationFn: (serviceId: string) => runReadonlyDiagnostics(serviceId),
  })

  const { nodes, edges, width, height, upstreamMap, downstreamMap } = useMemo(() => {
    const byId = new Map(services.map((s) => [s.id, s]))
    const down = new Map<string, string[]>()
    const up = new Map<string, string[]>()
    for (const s of services) {
      down.set(s.id, s.depends_on.filter((d) => byId.has(d)))
      up.set(s.id, [])
    }
    for (const s of services) {
      for (const dep of down.get(s.id) ?? []) {
        up.get(dep)?.push(s.id)
      }
    }

    // Compute topological depth (longest path from a root)
    const depth = new Map<string, number>()
    const visiting = new Set<string>()
    const getDepth = (id: string): number => {
      if (depth.has(id)) return depth.get(id)!
      if (visiting.has(id)) return 0
      visiting.add(id)
      const callers = up.get(id) ?? []
      const d = callers.length === 0 ? 0 : 1 + Math.max(...callers.map(getDepth))
      visiting.delete(id)
      depth.set(id, d)
      return d
    }
    for (const s of services) getDepth(s.id)

    const cols = new Map<number, ServiceEntry[]>()
    for (const s of services) {
      const c = depth.get(s.id) ?? 0
      const list = cols.get(c) ?? []
      list.push(s)
      cols.set(c, list)
    }

    const maxCol = Math.max(0, ...cols.keys())
    const maxRows = Math.max(1, ...[...cols.values()].map((l) => l.length))
    const placed: NodePos[] = []
    const posMap = new Map<string, NodePos>()

    for (let c = 0; c <= maxCol; c++) {
      const colItems = cols.get(c) ?? []
      colItems.forEach((service, row) => {
        const x = PAD_X + c * (NODE_W + COL_GAP)
        const y = PAD_Y + row * (NODE_H + ROW_GAP)
        const np = { service, col: c, row, x, y }
        placed.push(np)
        posMap.set(service.id, np)
      })
    }

    const edgeList: { from: NodePos; to: NodePos }[] = []
    for (const s of services) {
      const from = posMap.get(s.id)
      if (!from) continue
      for (const depId of down.get(s.id) ?? []) {
        const to = posMap.get(depId)
        if (to) edgeList.push({ from, to })
      }
    }

    return {
      nodes: placed,
      edges: edgeList,
      width: PAD_X * 2 + (maxCol + 1) * NODE_W + maxCol * COL_GAP,
      height: PAD_Y * 2 + maxRows * NODE_H + (maxRows - 1) * ROW_GAP,
      upstreamMap: up,
      downstreamMap: down,
    }
  }, [services])

  const activeIncidentsByService = useMemo(() => {
    const map = new Map<string, Incident[]>()
    for (const s of services) {
      map.set(
        s.id,
        incidents.filter((inc) => matchesService(inc, s.id)),
      )
    }
    return map
  }, [services, incidents])

  if (services.length === 0) {
    return <EmptyState>No services configured in services.yaml.</EmptyState>
  }

  const activeSelected = selectedId && services.some((s) => s.id === selectedId) ? selectedId : services[0].id
  const upstreamSet = collectReachable(activeSelected, upstreamMap)
  const downstreamSet = collectReachable(activeSelected, downstreamMap)
  const selectedService = services.find((s) => s.id === activeSelected)!
  const selectedIncidents = activeIncidentsByService.get(activeSelected) ?? []
  const selectedSlo = sloConfig?.services?.[activeSelected]

  return (
    <div className="space-y-4">
      {/* Legend */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted">
        <div className="flex flex-wrap items-center gap-3">
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-red-500" /> Active incident
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-accent" /> Selected node
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-amber-500" /> Upstream caller (blast impact)
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-sky-500" /> Downstream dependency
          </span>
        </div>
        <span>Click any service node to inspect blast radius &amp; SLOs</span>
      </div>

      {/* Interactive Graph Canvas */}
      <div className="overflow-x-auto rounded-lg border border-border bg-secondary/25 p-2">
        <div className="relative" style={{ width: Math.max(width, 640), height: Math.max(height, 240) }}>
          <svg
            width={Math.max(width, 640)}
            height={Math.max(height, 240)}
            className="pointer-events-none absolute inset-0"
            aria-hidden="true"
          >
            <defs>
              <marker id="arrow-muted" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto">
                <path d="M0,1 L7,4 L0,7 Z" fill="#94a3b8" />
              </marker>
              <marker id="arrow-active" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto">
                <path d="M0,1 L7,4 L0,7 Z" fill="#2563eb" />
              </marker>
            </defs>
            {edges.map(({ from, to }) => {
              const x1 = from.x + NODE_W
              const y1 = from.y + NODE_H / 2
              const x2 = to.x
              const y2 = to.y + NODE_H / 2
              const dx = (x2 - x1) * 0.5
              const isHighlighted =
                from.service.id === activeSelected ||
                to.service.id === activeSelected ||
                (upstreamSet.has(from.service.id) && (upstreamSet.has(to.service.id) || to.service.id === activeSelected)) ||
                (downstreamSet.has(to.service.id) && (downstreamSet.has(from.service.id) || from.service.id === activeSelected))

              return (
                <path
                  key={`${from.service.id}->${to.service.id}`}
                  d={`M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}`}
                  fill="none"
                  stroke={isHighlighted ? '#2563eb' : '#cbd5e1'}
                  strokeWidth={isHighlighted ? 2.2 : 1.5}
                  markerEnd={isHighlighted ? 'url(#arrow-active)' : 'url(#arrow-muted)'}
                />
              )
            })}
          </svg>

          {nodes.map(({ service, x, y }) => {
            const svcIncidents = activeIncidentsByService.get(service.id) ?? []
            const openIncidents = svcIncidents.filter((i) => i.status !== 'RESOLVED')
            const isSelected = service.id === activeSelected
            const isUp = upstreamSet.has(service.id)
            const isDown = downstreamSet.has(service.id)
            const isRelated = isSelected || isUp || isDown

            let ring = 'border-border bg-card hover:border-slate-400'
            if (isSelected) ring = 'border-accent bg-blue-50/70 ring-2 ring-accent/30'
            else if (openIncidents.length > 0) ring = 'border-red-400 bg-red-50/60'
            else if (isUp) ring = 'border-amber-400 bg-amber-50/50'
            else if (isDown) ring = 'border-sky-400 bg-sky-50/50'

            return (
              <button
                key={service.id}
                type="button"
                onClick={() => setSelectedId(service.id)}
                style={{ left: x, top: y, width: NODE_W, height: NODE_H }}
                className={`absolute flex flex-col justify-between rounded-lg border p-2.5 text-left shadow-xs transition-[color,background-color,border-color,box-shadow,transform] ${ring} ${
                  !isRelated && activeSelected ? 'opacity-65 hover:opacity-100' : ''
                }`}
              >
                <div className="flex items-center justify-between gap-1.5">
                  <Mono className="truncate text-xs font-semibold text-ink">{service.id}</Mono>
                  {openIncidents.length > 0 ? (
                    <span
                      title={`${openIncidents.length} open incident(s)`}
                      className="inline-flex items-center gap-0.5 rounded-full bg-red-600 px-1.5 py-0.5 text-[10px] font-semibold text-white"
                    >
                      <AlertTriangle className="h-2.5 w-2.5" />
                      {openIncidents.length}
                    </span>
                  ) : (
                    <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-600" />
                  )}
                </div>

                <div className="flex items-center justify-between gap-1 text-[10px] text-muted">
                  <span className="truncate">{service.owner}</span>
                  {service.edge_path && (
                    <span className="rounded bg-secondary px-1 py-0.5 font-medium text-ink/75">edge</span>
                  )}
                </div>
              </button>
            )
          })}
        </div>
      </div>

      {/* Selected Service Blast-Radius Inspector */}
      <div className="grid gap-4 md:grid-cols-3">
        <div className="rounded-lg border border-border bg-card p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <Mono className="text-sm font-semibold text-ink">{selectedService.id}</Mono>
            {selectedService.edge_path ? <Badge tone="blue">Edge Path</Badge> : <Badge>Internal</Badge>}
          </div>
          <div className="space-y-1.5 text-xs text-ink/80">
            <p className="flex items-center gap-1.5">
              <Users className="h-3.5 w-3.5 text-muted" />
              <span className="text-muted">Owner:</span> <Mono>{selectedService.owner}</Mono>
            </p>
            <p className="flex items-center gap-1.5">
              <Shield className="h-3.5 w-3.5 text-muted" />
              <span className="text-muted">SLO Objective:</span>{' '}
              <Mono>{selectedSlo ? `${(selectedSlo.objective * 100).toFixed(2)}% (${selectedSlo.window_days}d)` : 'Not configured'}</Mono>
            </p>
            <p className="flex items-center gap-1.5">
              <Layers className="h-3.5 w-3.5 text-muted" />
              <span className="text-muted">Blast Radius:</span>{' '}
              <span>{upstreamSet.size} upstream · {downstreamSet.size} downstream</span>
            </p>
          </div>
        </div>

        <div className="rounded-lg border border-border bg-card p-4 space-y-2.5">
          <p className="flex items-center gap-1.5 text-xs font-semibold text-ink">
            <GitBranch className="h-3.5 w-3.5 text-accent" />
            Dependency &amp; Impact Paths
          </p>
          <div className="space-y-2 text-xs">
            <div>
              <span className="text-[11px] font-medium text-amber-800">Upstream callers (impacted if this fails):</span>
              <div className="mt-1 flex flex-wrap gap-1">
                {upstreamSet.size > 0 ? (
                  [...upstreamSet].map((id) => (
                    <button
                      key={id}
                      type="button"
                      onClick={() => setSelectedId(id)}
                      className="rounded bg-amber-50 px-1.5 py-0.5 font-mono text-[11px] text-amber-900 ring-1 ring-amber-200 hover:bg-amber-100"
                    >
                      {id}
                    </button>
                  ))
                ) : (
                  <span className="text-muted">None (entry point)</span>
                )}
              </div>
            </div>
            <div>
              <span className="text-[11px] font-medium text-sky-800">Downstream dependencies:</span>
              <div className="mt-1 flex flex-wrap gap-1">
                {downstreamSet.size > 0 ? (
                  [...downstreamSet].map((id) => (
                    <button
                      key={id}
                      type="button"
                      onClick={() => setSelectedId(id)}
                      className="rounded bg-sky-50 px-1.5 py-0.5 font-mono text-[11px] text-sky-900 ring-1 ring-sky-200 hover:bg-sky-100"
                    >
                      {id}
                    </button>
                  ))
                ) : (
                  <span className="text-muted">Leaf service (no dependencies)</span>
                )}
              </div>
            </div>
          </div>
        </div>

        <div className="rounded-lg border border-border bg-card p-4 space-y-2.5">
          <p className="text-xs font-semibold text-ink">
            Correlated Incidents ({selectedIncidents.length})
          </p>
          {selectedIncidents.length === 0 ? (
            <p className="text-xs text-muted">No incidents correlated with {selectedService.id}.</p>
          ) : (
            <ul className="max-h-36 space-y-1.5 overflow-auto">
              {selectedIncidents.map((inc) => (
                <li key={inc.id}>
                  <button
                    type="button"
                    onClick={() => navigate(`/incidents/${encodeURIComponent(inc.id)}`)}
                    className="flex w-full items-center justify-between gap-2 rounded border border-border/70 bg-secondary/30 px-2.5 py-1.5 text-left text-xs hover:bg-secondary"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <SeverityBadge severity={inc.severity} />
                        <StatusBadge status={inc.status} />
                      </div>
                      <p className="mt-0.5 truncate font-medium text-ink">{inc.title}</p>
                    </div>
                    <ArrowRight className="h-3.5 w-3.5 shrink-0 text-muted" />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>

      {/* HolmesGPT-inspired Read-Only Diagnostics */}
      <div className="rounded-lg border border-border bg-card p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <p className="flex items-center gap-1.5 text-xs font-semibold text-ink">
              <Stethoscope className="h-3.5 w-3.5 text-accent" />
              Read-Only Service Diagnostics ({selectedService.id})
            </p>
            <p className="text-[11px] text-muted">
              HolmesGPT-style strictly read-only probes across Kubernetes, Git history, and Prometheus/Loki/Tempo.
            </p>
          </div>
          <Button
            variant="secondary"
            disabled={diagMutation.isPending}
            onClick={() => diagMutation.mutate(selectedService.id)}
          >
            <span className="inline-flex items-center gap-1.5">
              <Stethoscope className="h-3.5 w-3.5" />
              {diagMutation.isPending ? 'Probing…' : 'Run Read-Only Diagnostics'}
            </span>
          </Button>
        </div>

        {diagMutation.data && diagMutation.data.service === selectedService.id && (
          <div className="grid gap-2.5 md:grid-cols-3">
            {diagMutation.data.findings.map((f) => (
              <div key={f.tool} className="rounded border border-border bg-secondary/25 p-2.5 text-xs space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <Mono className="font-semibold text-ink">{f.tool}</Mono>
                  <Badge tone={f.status === 'ok' ? 'green' : f.status === 'warning' ? 'amber' : 'red'}>
                    {f.status}
                  </Badge>
                </div>
                <p className="text-ink/80">{f.summary}</p>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
