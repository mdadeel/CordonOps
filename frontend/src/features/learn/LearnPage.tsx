import { PageHeader, Panel, Chip } from '@/shared/ui'

const LESSONS = [
  ['R14 · Caller is not always cause', 'payments-api reports the 503s, but the attributed bottleneck is ledger-service.'],
  ['Keep user impact separate from internal noise', 'Measure the request SLI at the edge and show excluded traffic separately.'],
  ['A successful change is not recovery', 'Keep an incident open until a human verifies the post-change SLO.'],
]

export function LearnPage() {
  return <>
    <PageHeader eyebrow="Govern · R14" title="Turn incident evidence into a safer next decision." lead="Learning notes summarize what this fixture demonstrates; they do not train a live model." />
    <div className="content-grid grid-3">{LESSONS.map(([title, note]) => <Panel key={title}><Chip tone="lime">FIXTURE LESSON</Chip><h2>{title}</h2><p>{note}</p></Panel>)}</div>
    <Panel title="What this demo cannot claim"><p className="help-text">These records are synthetic. They do not establish production performance, customer outcomes, or model accuracy.</p></Panel>
  </>
}
