import { useSyncExternalStore } from 'react'

function subscribe(onChange: () => void): () => void {
  window.addEventListener('hashchange', onChange)
  return () => window.removeEventListener('hashchange', onChange)
}

function currentPath(): string {
  const raw = window.location.hash.replace(/^#/, '').split('?')[0]
  if (raw === '' || raw === '/' || !raw.startsWith('/')) return '/'
  return raw
}

function currentSearch(): string {
  const raw = window.location.hash.replace(/^#/, '')
  const idx = raw.indexOf('?')
  return idx === -1 ? '' : raw.slice(idx + 1)
}

/** Current hash route as a path such as "/" or "/incidents/INC-A". Re-renders on navigation. */
export function useRoute(): string {
  return useSyncExternalStore(subscribe, currentPath, () => '/')
}

/** Current hash query string (without leading "?") such as "scenario=A". Re-renders on navigation. */
export function useHashSearch(): string {
  return useSyncExternalStore(subscribe, currentSearch, () => '')
}

export function navigate(path: string): void {
  window.location.hash = path
}
