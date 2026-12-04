import { TOOLS } from '@/api/fixtures/consoleFixtures'
import { useConsole } from '@/state/useConsole'
import { Chip, PageHeader, Panel, Stat } from '@/shared/ui'

const LEVELS = [
  ['L0', 'Observe', 'Read only. No action.'],
  ['L1', 'Suggest', 'Propose a bounded action.'],
  ['L2', 'Act with approval', 'Wait for a named human.'],
  ['L3', 'Act within guardrails', 'Act only inside code-enforced limits.'],
]

const LAYERS = [
  ['INPUT', 'Reject unsupported input.'],
  ['TOOL', 'Expose only typed operations.'],
  ['OUTPUT', 'Check outputs before use.'],
  ['POLICY', 'Apply rules outside the model.'],
  ['BUDGET', 'Bound per-incident work.'],
]

export function AgentPage() {
  const { state } = useConsole()
  return <>
    <PageHeader eyebrow="Agent · R15 · R16" title="A bounded agent, not a chatbot." lead="The model reads evidence. The platform enforces permissions, approvals and limits outside the model." />
    <div className="content-grid grid-4">{LEVELS.map(([level, title, note], index) => <Panel key={level}>
      <div className="panel-heading"><Chip tone={state.autonomy === index ? 'lime' : 'neutral'}>{level}{state.autonomy === index ? ' · CURRENT' : ''}</Chip></div><h2>{title}</h2><p className="help-text">{note}</p>
    </Panel>)}</div>
    <div className="content-grid grid-2">
      <Panel title="Typed tools"><div className="table-wrap"><table className="ui-table"><thead><tr><th>Tool</th><th>Autonomy</th><th>Type</th></tr></thead><tbody>{TOOLS.map((tool) => <tr key={tool.name}><td className="mono">{tool.name}</td><td>{tool.levels}</td><td><Chip tone="lime">TYPED</Chip></td></tr>)}</tbody></table></div></Panel>
      <Panel title="Guardrail layers"><div className="guard-list">{LAYERS.map(([name, rule]) => <div className="guard-row" key={name}><p>{name}<small>{rule}</small></p><Chip tone="lime">CODE</Chip></div>)}</div><p className="help-text">A prompt is not a guardrail.</p></Panel>
    </div>
    <div className="content-grid grid-3">
      <Stat label="Steps per incident" value="25" note="Demo step budget." />
      <Stat label="Token budget" value="Not specified" note="No unprovided limit is invented." />
      <Stat label="Tool calls" value="Not specified" note="Limits are shown only when supplied." />
    </div>
  </>
}
