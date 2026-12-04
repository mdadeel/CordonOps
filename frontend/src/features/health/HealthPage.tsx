import { useConsole } from '@/state/useConsole'
import { Button, Chip, PageHeader, Panel } from '@/shared/ui'

export function HealthPage() {
  const { state, update, record, notify } = useConsole()
  function change(action: string) {
    if (state.role !== 'platform') return notify('Only Platform engineer can change platform health in the demo.')
    if (action === 'api') update({ apiInstances: state.apiInstances === 2 ? 1 : 2 })
    if (action === 'worker') {
      const workerUp = !state.workerUp
      update(workerUp && state.workerQueued
        ? { workerUp, workerQueued: false, incidentStatus: 'VERIFYING' }
        : { workerUp })
    }
    if (action === 'telemetryA') update({ telemetryA: !state.telemetryA })
    if (action === 'telemetryB') update({ telemetryB: !state.telemetryB })
    if (action === 'reasoning') update({ reasoning: state.reasoning === 'fault' ? 'llm' : 'fault' })
    record('HEALTH_CHANGED', `${action} state toggled in local fixture.`)
    if (action === 'worker' && !state.workerUp && state.workerQueued) {
      record('OUTBOX_PROCESSED', 'Queued fixture action started after worker recovery.', true)
      notify('Worker recovered. The fixture action moved to verification.')
    }
  }
  const items = [
    { name: 'API instances', value: `${state.apiInstances}/2`, tone: state.apiInstances === 2 ? 'lime' as const : 'warn' as const, action: 'api', label: 'Toggle API instance' },
    { name: 'Worker', value: state.workerUp ? 'Up' : 'Down', tone: state.workerUp ? 'lime' as const : 'danger' as const, action: 'worker', label: 'Toggle worker' },
    { name: 'Telemetry path A', value: state.telemetryA ? 'Up' : 'Down', tone: state.telemetryA ? 'lime' as const : 'danger' as const, action: 'telemetryA', label: 'Toggle telemetry path A' },
    { name: 'Telemetry path B', value: state.telemetryB ? 'Up' : 'Down', tone: state.telemetryB ? 'lime' as const : 'danger' as const, action: 'telemetryB', label: 'Toggle telemetry path B' },
    { name: 'Reasoning adapter', value: state.reasoning === 'fault' ? 'Rules fallback' : 'Available', tone: state.reasoning === 'fault' ? 'warn' as const : 'lime' as const, action: 'reasoning', label: 'Toggle reasoning adapter' },
  ]
  return <>
    <PageHeader eyebrow="System · R13 · R17" title="Know what is degraded before you rely on it." lead="These controls simulate health changes in local fixture state only." />
    <div className="content-grid grid-2">{items.map((item) => <Panel key={item.name}><div className="panel-heading"><h2>{item.name}</h2><Chip tone={item.tone}>{item.value}</Chip></div><Button onClick={() => change(item.action)}>{item.label}</Button></Panel>)}</div>
    <Panel title="Failover behavior"><p>If both telemetry paths are down, the console becomes read-only. If one remains, reads fail over to it. Worker-down actions queue in the outbox.</p></Panel>
  </>
}
