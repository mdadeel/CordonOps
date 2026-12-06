import { useQuery } from '@tanstack/react-query'
import {
  getAcceptance,
  getAlertGroups,
  getApprovals,
  getAuditLogs,
  getCalibration,
  getIncident,
  getIncidents,
  getKillSwitch,
  getNotifications,
  getObsHealth,
  getReadyStatus,
  getReasoningAdapter,
  getSample,
  getScenarios,
  getServices,
  getSloConfig,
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

export const useAuditLogs = (limit = 100, incidentId?: string) =>
  useQuery({ queryKey: ['audit-logs', limit, incidentId], queryFn: () => getAuditLogs(limit, incidentId) })

export const useAcceptance = () => useQuery({ queryKey: ['acceptance'], queryFn: getAcceptance })

export const useReadyStatus = () => useQuery({ queryKey: ['ready'], queryFn: getReadyStatus })

export const useObsHealth = () => useQuery({ queryKey: ['obs-health'], queryFn: getObsHealth })

export const useCalibration = () => useQuery({ queryKey: ['calibration'], queryFn: getCalibration })

export const useSloConfig = () => useQuery({ queryKey: ['slo-config'], queryFn: getSloConfig })

export const useServices = () => useQuery({ queryKey: ['services'], queryFn: getServices })

export const useNotifications = () => useQuery({ queryKey: ['notifications'], queryFn: getNotifications })

export const useAlertGroups = () => useQuery({ queryKey: ['alert-groups'], queryFn: getAlertGroups })
