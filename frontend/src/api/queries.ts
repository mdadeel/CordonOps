import { useQuery } from '@tanstack/react-query'
import {
  getAcceptance,
  getApprovals,
  getAuditLogs,
  getIncident,
  getIncidents,
  getKillSwitch,
  getReasoningAdapter,
  getSample,
  getScenarios,
} from './client'

export const useIncidents = () => useQuery({ queryKey: ['incidents'], queryFn: getIncidents })

export const useIncident = (id: string) =>
  useQuery({ queryKey: ['incident', id], queryFn: () => getIncident(id) })

export const useApprovals = () => useQuery({ queryKey: ['approvals'], queryFn: getApprovals })

export const useSample = () => useQuery({ queryKey: ['sample'], queryFn: getSample })

export const useScenarios = () => useQuery({ queryKey: ['scenarios'], queryFn: getScenarios })

export const useKillSwitch = () => useQuery({ queryKey: ['kill-switch'], queryFn: getKillSwitch })

export const useReasoningAdapter = () =>
  useQuery({ queryKey: ['reasoning-adapter'], queryFn: getReasoningAdapter })

export const useAuditLogs = (limit = 100) =>
  useQuery({ queryKey: ['audit-logs', limit], queryFn: () => getAuditLogs(limit) })

export const useAcceptance = () => useQuery({ queryKey: ['acceptance'], queryFn: getAcceptance })
