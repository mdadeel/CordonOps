import { createContext } from 'react'
import type { ConsoleState } from './consoleTypes'

interface ConsoleContextValue {
  state: ConsoleState
  storageWarning: boolean
  feedback: string
  update: (patch: Partial<ConsoleState>) => void
  record: (type: string, note: string, seed?: boolean) => void
  notify: (message: string) => void
  reset: () => void
}

export const ConsoleContext = createContext<ConsoleContextValue | null>(null)
