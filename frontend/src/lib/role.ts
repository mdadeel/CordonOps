import { createContext, useContext } from 'react'

export type ActiveRole = 'operator' | 'sre-lead' | 'viewer'

export const ActiveRoleContext = createContext<{
  role: ActiveRole
  setRole: (role: ActiveRole) => void
}>({ role: 'operator', setRole: () => {} })

export function useActiveRole() {
  return useContext(ActiveRoleContext)
}
