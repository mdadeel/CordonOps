import { useMemo, useState } from 'react'
import { EVIDENCE } from '@/api/fixtures/consoleFixtures'
import { PageHeader, Panel, Chip, EmptyState } from '@/shared/ui'

export function EvidencePage() {
  const [query, setQuery] = useState('')
  const rows = useMemo(() => EVIDENCE.filter((item) => `${item.type} ${item.query} ${item.source}`.toLowerCase().includes(query.toLowerCase())), [query])
  return <>
    <PageHeader eyebrow="Analyze · R9" title="Which evidence supports the attribution?" lead="Search metrics, logs, traces and configuration records. Failed joins stay visible instead of disappearing." />
    <Panel title="Evidence records">
      <label className="form-stack">Search evidence<input className="ui-input" type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Filter by source, type or query" /></label>
      {rows.length ? <div className="table-wrap"><table className="ui-table"><thead><tr><th>Type</th><th>Query</th><th>Source</th><th>Time</th></tr></thead><tbody>
        {rows.map((item) => <tr key={item.type}><td><Chip tone={item.type === 'gap' ? 'warn' : 'lime'}>{item.type.toUpperCase()}</Chip></td><td className="mono">{item.query}{item.seed && <Chip tone="warn">SEED</Chip>}</td><td>{item.source}</td><td className="metric">{item.time} BST</td></tr>)}
      </tbody></table></div> : <EmptyState>No evidence matches that query.</EmptyState>}
    </Panel>
    <Panel title="Could not join"><p className="help-text">A missing join is shown as a gap; it is not turned into a cause.</p><div className="guard-row"><p className="mono">fx-rates-cache ↔ fx-rates-service<small>Near-duplicate names; join not made.</small></p><Chip tone="warn">GAP</Chip></div></Panel>
  </>
}
