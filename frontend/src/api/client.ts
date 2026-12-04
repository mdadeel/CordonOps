import { SAMPLE } from './fixtures/sample'
import type { Approval, Incident, SampleData } from '../domain/types'

// The API does not exist yet. Every call resolves the typed sample so the console can be built and
// reviewed now. When the routes exist, replace the bodies with relative fetches such as
// fetch('/api/v1/incidents'). Never call localhost from the browser.

async function load(): Promise<SampleData> {
  return SAMPLE
}

export async function getIncidents(): Promise<Incident[]> {
  return (await load()).incidents
}

export async function getIncident(id: string): Promise<Incident | undefined> {
  return (await load()).incidents.find((incident) => incident.id === id)
}

export async function getApprovals(): Promise<Approval[]> {
  return (await load()).approvals
}

export async function getSample(): Promise<SampleData> {
  return load()
}
