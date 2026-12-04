export type ConsoleRole = 'sre' | 'platform' | 'owner' | 'manager'
export type ConsoleEvent = { time: string; actor: string; type: string; note: string; seed?: boolean }

export interface ConsoleState {
  role: ConsoleRole
  autonomy: number
  previousAutonomy: number
  killSwitch: boolean
  workerUp: boolean
  apiInstances: number
  telemetryA: boolean
  telemetryB: boolean
  reasoning: 'llm' | 'rules' | 'fault'
  selectedScenario: string
  objective: number
  canaryExcluded: boolean
  mesh429Excluded: boolean
  retriesExcluded: boolean
  incidentStatus: string
  attributionConfirmed: boolean
  approval: 'missing' | 'pending' | 'approved' | 'rejected'
  approvedBy: string
  verified: boolean
  verificationResult: string
  workerQueued: boolean
  actionValue: number
  events: ConsoleEvent[]
}
