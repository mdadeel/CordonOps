import { useQuery } from '@tanstack/react-query'
import { getApprovals, getIncident, getIncidents, getSample } from '../client'

export const useIncidents = () => useQuery({ queryKey: ['incidents'], queryFn: getIncidents })

export const useIncident = (id: string) =>
  useQuery({ queryKey: ['incident', id], queryFn: () => getIncident(id) })

export const useApprovals = () => useQuery({ queryKey: ['approvals'], queryFn: getApprovals })

export const useSample = () => useQuery({ queryKey: ['sample'], queryFn: getSample })
