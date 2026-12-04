import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { ConsoleContext } from './consoleContext'
import type { ConsoleEvent, ConsoleState } from './consoleTypes'

const STORAGE_KEY = 'cbops-console-v1'

const INITIAL_STATE: ConsoleState = {
  role: 'sre',
  autonomy: 2,
  previousAutonomy: 2,
  killSwitch: false,
  workerUp: true,
  apiInstances: 2,
  telemetryA: true,
  telemetryB: true,
  reasoning: 'llm',
  selectedScenario: 'A',
  objective: 99.9,
  canaryExcluded: true,
  mesh429Excluded: true,
  retriesExcluded: true,
  incidentStatus: 'ATTRIBUTED',
  attributionConfirmed: false,
  approval: 'missing',
  approvedBy: '',
  verified: false,
  verificationResult: '',
  workerQueued: false,
  actionValue: 200,
  events: [
    { time: '02:01', actor: 'farhana.akter', type: 'CHANGE', note: 'CFG-014 changed ledger connection pool maxConnections 200 → 20.' },
    { time: '02:05', actor: 'platform', type: 'OBSERVED', note: 'payments-api 503s reached 14.2%; pods 6/6 Ready.' },
    { time: '02:12', actor: 'agent', type: 'ATTRIBUTED', note: 'DestinationRule/ledger-service identified as the cause.' },
  ],
}

function readState(): { value: ConsoleState; warning: boolean } {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return { value: INITIAL_STATE, warning: false }
    const parsed: unknown = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return { value: INITIAL_STATE, warning: true }
    const saved = parsed as Partial<ConsoleState>
    const role = ['sre', 'platform', 'owner', 'manager'].includes(String(saved.role)) ? saved.role! : INITIAL_STATE.role
    const autonomy = Number.isInteger(saved.autonomy) && saved.autonomy! >= 0 && saved.autonomy! <= 3 ? saved.autonomy! : INITIAL_STATE.autonomy
    const objective = [99, 99.5, 99.9].includes(Number(saved.objective)) ? Number(saved.objective) : INITIAL_STATE.objective
    const events = Array.isArray(saved.events)
      ? saved.events.filter((event): event is ConsoleEvent => !!event && typeof event === 'object' && typeof event.time === 'string' && typeof event.actor === 'string' && typeof event.type === 'string' && typeof event.note === 'string')
      : INITIAL_STATE.events
    return {
      value: {
        ...INITIAL_STATE,
        ...saved,
        role,
        autonomy,
        objective,
        events,
        apiInstances: saved.apiInstances === 1 ? 1 : 2,
        approval: ['missing', 'pending', 'approved', 'rejected'].includes(String(saved.approval)) ? saved.approval! : INITIAL_STATE.approval,
        reasoning: ['llm', 'rules', 'fault'].includes(String(saved.reasoning)) ? saved.reasoning! : INITIAL_STATE.reasoning,
      },
      warning: false,
    }
  } catch {
    return { value: INITIAL_STATE, warning: true }
  }
}

export function ConsoleProvider({ children }: { children: ReactNode }) {
  const [initial] = useState(readState)
  const [state, setState] = useState(initial.value)
  const storageWarning = initial.warning
  const [feedback, setFeedback] = useState('')
  const timeout = useRef<number | undefined>(undefined)

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state))
    } catch (error) {
      console.error('Unable to persist the operator-console fixture state.', error)
    }
  }, [state])

  const update = useCallback((patch: Partial<ConsoleState>) => {
    setState((current) => ({ ...current, ...patch }))
  }, [])

  const record = useCallback((type: string, note: string, seed = false) => {
    const event = { time: new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Dhaka', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date()), actor: state.role, type, note, seed }
    setState((current) => ({ ...current, events: [...current.events, event] }))
  }, [state.role])

  const notify = useCallback((message: string) => {
    setFeedback(message)
    window.clearTimeout(timeout.current)
    timeout.current = window.setTimeout(() => setFeedback(''), 5000)
  }, [])

  const reset = useCallback(() => {
    setState(INITIAL_STATE)
    setFeedback('Demo state reset.')
  }, [])

  const value = useMemo(() => ({ state, storageWarning, feedback, update, record, notify, reset }), [state, storageWarning, feedback, update, record, notify, reset])
  return <ConsoleContext.Provider value={value}>{children}</ConsoleContext.Provider>
}
