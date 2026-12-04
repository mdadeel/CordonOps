import { useMemo, useState } from 'react'
import { CHANGES } from '@/api/fixtures/consoleFixtures'
import { PageHeader, Panel, Chip, EmptyState } from '@/shared/ui'

export function ChangesPage() {
  const [query, setQuery] = useState('')
  const rows = useMemo(() => CHANGES.filter((change) => `${change.id} ${change.object} ${change.field} ${change.author}`.toLowerCase().includes(query.toLowerCase())), [query])
  return <>
    <PageHeader eyebrow="Analyze · R10" title="What changed before the errors?" lead="The exact object, field and old/new value matter. Git is the remediation path; out-of-band changes are not silently reverted." />
    <Panel title="Configuration changes">
      <label className="form-stack">Filter changes<input className="ui-input" type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search ID, object, field or author" /></label>
      {rows.length ? <div className="table-wrap"><table className="ui-table"><thead><tr><th>ID</th><th>Time</th><th>Repository</th><th>Object / field</th><th>Old → new</th><th>Author</th><th>Recency</th></tr></thead><tbody>
        {rows.map((change) => <tr key={change.id}><td className="mono">{change.id}{change.seed && <Chip tone="warn">SEED</Chip>}</td><td className="metric">{change.time} BST</td><td>{change.repo}</td><td className="mono">{change.object}<br />{change.field}</td><td className="mono">{change.oldValue} → {change.newValue}</td><td>{change.author}</td><td>{change.id === 'CFG-014' ? <Chip tone="warn">Recent human change · hold</Chip> : change.seed ? <Chip tone="warn">SEED</Chip> : <Chip>Recorded</Chip>}</td></tr>)}
      </tbody></table></div> : <EmptyState>No changes match.</EmptyState>}
    </Panel>
  </>
}
