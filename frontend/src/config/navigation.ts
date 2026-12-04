export type RouteKey =
  | 'overview'
  | 'incidents'
  | 'approvals'
  | 'slo'
  | 'evidence'
  | 'changes'
  | 'agent'
  | 'scenarios'
  | 'history'
  | 'learn'
  | 'health'
  | 'config'

export interface NavItem {
  key: RouteKey
  label: string
  path: `#/${string}`
  group: string
  tag?: string
}

export const NAVIGATION: NavItem[] = [
  { key: 'overview', label: 'Overview', path: '#/overview', group: 'Operate', tag: 'R1 · R3' },
  { key: 'incidents', label: 'Incidents', path: '#/incidents', group: 'Operate' },
  { key: 'approvals', label: 'Approvals', path: '#/approvals', group: 'Operate' },
  { key: 'slo', label: 'SLOs & budget', path: '#/slo', group: 'Analyze', tag: 'R1 · R8' },
  { key: 'evidence', label: 'Evidence', path: '#/evidence', group: 'Analyze', tag: 'R9' },
  { key: 'changes', label: 'Changes', path: '#/changes', group: 'Analyze', tag: 'R10' },
  { key: 'agent', label: 'Agent runs', path: '#/agent', group: 'Agent', tag: 'R15 · R16' },
  { key: 'scenarios', label: 'Scenarios', path: '#/scenarios', group: 'Agent', tag: 'A–R' },
  { key: 'history', label: 'History & audit', path: '#/history', group: 'Govern', tag: 'R5' },
  { key: 'learn', label: 'Learn', path: '#/learn', group: 'Govern', tag: 'R14' },
  { key: 'health', label: 'Platform health', path: '#/health', group: 'System', tag: 'R13 · R17' },
  { key: 'config', label: 'Configuration', path: '#/config', group: 'System' },
]

export const NAV_GROUPS = [...new Set(NAVIGATION.map((item) => item.group))]
