import { SCENARIOS } from '@/api/fixtures/consoleFixtures'
import { useConsole } from '@/state/useConsole'
import { Button, Chip, PageHeader, Panel } from '@/shared/ui'

export function ScenariosPage({ selected }: { selected: string }) {
  const { state, update, record, notify } = useConsole()
  const current = SCENARIOS.find((scenario) => scenario.letter === (selected || state.selectedScenario))
  function replay(letter: string, decision: string) {
    update({ selectedScenario: letter })
    record('SCENARIO_REPLAY', `Scenario ${letter}: ${decision}`, SCENARIOS.find((item) => item.letter === letter)?.seed)
    notify(`Fixture decision loaded for scenario ${letter}. No production action ran.`)
  }
  return <>
    <PageHeader eyebrow="Agent · Scenarios A–R" title="Which edge case changes the decision?" lead="Open a fixture to see what the platform attributes, what it holds, and where it refuses." />
    <div className="scenario-grid">{SCENARIOS.map((scenario) => <Panel key={scenario.letter} className="scenario-card">
      <div className="panel-heading"><span className="scenario-letter">{scenario.letter}</span>{scenario.seed && <Chip tone="warn">SEED</Chip>}</div>
      <strong>{scenario.title}</strong><p>{scenario.decision}</p>
      <Button onClick={() => replay(scenario.letter, scenario.decision)}>Replay</Button>
    </Panel>)}</div>
    {current && <Panel title={`Scenario ${current.letter} · ${current.title}`}>
      <p>{current.decision}</p><p className="help-text">Fixture replay only. Expected decision is shown; no production action runs.</p>
      <Button variant="primary" onClick={() => replay(current.letter, current.decision)}>Run replay</Button>
    </Panel>}
  </>
}
