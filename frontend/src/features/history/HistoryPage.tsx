import { useMemo, useState } from 'react'
import { useConsole } from '@/state/useConsole'
import { Button, Chip, PageHeader, Panel, EmptyState } from '@/shared/ui'

export function HistoryPage() {
  const { state } = useConsole()
  const [actor, setActor] = useState('All')
  const [type, setType] = useState('All')
  const events = useMemo(() => state.events.filter((event) => (actor === 'All' || event.actor === actor) && (type === 'All' || event.type === type)), [state.events, actor, type])
  function exportHistory() {
    const blob = new Blob([JSON.stringify(events, null, 2)], { type: 'application/json' })
    const href = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = href
    link.download = 'cha-bagan-history.json'
    link.click()
    window.setTimeout(() => URL.revokeObjectURL(href), 1000)
  }
  return <>
    <PageHeader eyebrow="Govern · R5" title="What did the system propose, and what did a human decide?" lead="The append-only demo history includes refusals, replays, role changes and operator decisions.">
      <Button onClick={exportHistory}>Export JSON</Button>
    </PageHeader>
    <div className="content-grid grid-2">
      <label className="form-stack">Actor<select className="ui-select" value={actor} onChange={(event) => setActor(event.target.value)}><option>All</option>{[...new Set(state.events.map((event) => event.actor))].map((value) => <option key={value}>{value}</option>)}</select></label>
      <label className="form-stack">Event type<select className="ui-select" value={type} onChange={(event) => setType(event.target.value)}><option>All</option>{[...new Set(state.events.map((event) => event.type))].map((value) => <option key={value}>{value}</option>)}</select></label>
    </div>
    <Panel title={`${events.length} recorded events`}>
      {!events.length ? <EmptyState>No events match those filters.</EmptyState> : <div className="timeline">{events.map((event, index) => <div className="timeline-item" key={`${event.time}-${index}`}><time>{event.time} BST</time><span className="timeline-dot" /><div className="timeline-copy"><strong>{event.type} · {event.actor} {event.seed && <Chip tone="warn">SEED</Chip>}</strong><span>{event.note}</span></div></div>)}</div>}
    </Panel>
  </>
}
