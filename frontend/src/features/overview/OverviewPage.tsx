import { SAMPLE } from '@/api/fixtures/sample'
import { SERVICES } from '@/api/fixtures/consoleFixtures'
import { useConsole } from '@/state/useConsole'
import { Button, Chip, PageHeader, Panel, Stat } from '@/shared/ui'
import { fmtBurn, fmtPct } from '@/shared/lib/format'

const incident = SAMPLE.incidents[0]
const points = [0.1, 0.1, 0.1, 0.1, 0.1, 14.2, 14.2, 14.2, 14.2, 14.2, 14.2, 14.2, 14.2]

function ErrorChart() {
  const coords = points.map((value, index) => {
    const x = 30 + index * 60
    const y = 156 - value / 16 * 140
    return `${index ? 'L' : 'M'} ${x} ${y.toFixed(1)}`
  }).join(' ')
  return <div className="chart-frame">
    <svg viewBox="0 0 760 194" role="img" aria-labelledby="edge-chart-title edge-chart-description">
      <title id="edge-chart-title">payments-api edge error rate</title>
      <desc id="edge-chart-description">The fixture shows a rise to 14.2 percent after the 02:01 config change.</desc>
      {[16, 8, 0].map((tick) => <g key={tick}><line className="chart-grid" x1="30" x2="750" y1={156 - tick / 16 * 140} y2={156 - tick / 16 * 140} /><text className="chart-label" x="2" y={160 - tick / 16 * 140}>{tick}%</text></g>)}
      <line className="chart-grid chart-dash" x1="30" x2="750" y1="155" y2="155" />
      <line className="chart-grid" x1="90" x2="90" y1="16" y2="156" />
      <path className="chart-line" d={coords} />
      <text className="chart-label" x="95" y="26">a41f9c2 · 02:01</text>
      <text className="chart-label" x="30" y="185">02:00</text><text className="chart-label" x="365" y="185">02:06</text><text className="chart-label" x="705" y="185">02:12 BST</text>
    </svg>
  </div>
}

export function OverviewPage() {
  const { state } = useConsole()
  const errorRate = incident.indicator.uvErrorRate
  const needs = state.role === 'platform'
    ? [{ title: 'Review GitOps ownership', note: 'Inspect the exact DestinationRule field before proposing a change.', href: '#/changes' }]
    : state.role === 'owner'
      ? [{ title: 'Inspect the evidence', note: 'Review the metric, log and trace references for ledger-service.', href: '#/evidence' }]
      : state.role === 'manager'
        ? [{ title: 'Review the error budget', note: 'A short-window incident does not describe the 30-day balance.', href: '#/slo' }]
        : [{ title: 'Review INC-A attribution', note: 'payments-api is the symptom; ledger-service is the attributed cause.', href: '#/incidents/INC-A?tab=summary' }]

  return <>
    <PageHeader eyebrow="Operate · R1 · R3 · Fixture replay" title="What's burning, what's broken, what's next?" lead="Stay on user-visible SLI, attribution and action state. Severity follows burn and impact, not report count.">
      <Button onClick={() => { window.location.hash = '#/incidents' }}>All incidents</Button>
      <Button variant="primary" onClick={() => { window.location.hash = '#/incidents/INC-A?tab=summary' }}>Review INC-A</Button>
    </PageHeader>
    <div className="content-grid grid-4">
      <Stat label="User-visible SLI" value={fmtPct(1 - errorRate, 2)} note={`${fmtPct(SAMPLE.objective, 1)} objective · gateway-edge`} />
      <Stat label="Burn · 5m" value={fmtBurn(incident.indicator.burn)} note="Long window unavailable; one window never pages alone." />
      <Stat label="30d budget left" value="Not enough data" note="This fixture has no 30-day history." />
      <Stat label="Open incidents" value={SAMPLE.incidents.filter((item) => item.status !== 'RESOLVED').length} note="Severity is not set by report count." />
    </div>
    <div className="content-grid grid-2 section-gap">
      <Panel title="Edge error rate">
        <div className="panel-heading"><p className="help-text">02:00–02:12 BST · fixture replay · 100 rps</p><Chip tone="warn">SIMULATED</Chip></div>
        <ErrorChart />
        <div className="chart-caption"><span>payments-api error rate</span><span>Dashed line: 0.1% objective error rate</span><span>Commit marker: 02:01</span></div>
      </Panel>
      <Panel title="Needs you now">
        <p className="help-text">Filtered for {state.role}.</p>
        <div className="needs-list">{needs.map((item) => <div className="needs-item" key={item.title}>
          <div><strong>{item.title}</strong><small>{item.note}</small></div>
          <a className="ui-button" href={item.href}>Review</a>
        </div>)}</div>
      </Panel>
    </div>
    <Panel title="Service path" className="service-panel">
      <p className="help-text">gateway-edge → payments-api → ledger-service</p>
      <div className="service-grid">{SERVICES.map((service) => <article key={service.name} className={`ui-panel service-card ${service.name === 'ledger-service' ? 'service-card--cause' : ''}`}>
        <div className="panel-heading"><h3>{service.name}</h3>{service.seed && <Chip tone="warn">SEED</Chip>}</div>
        <p>{service.owner} · {service.role}</p>
        <p className="service-value">User errors {service.userError} · internal {service.internalError}</p>
        <p className="service-value">Burn {service.burn} · budget left {service.budget}</p>
      </article>)}</div>
    </Panel>
  </>
}
