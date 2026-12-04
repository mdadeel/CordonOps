import { useSyncExternalStore } from 'react'

function subscribe(onChange: () => void): () => void {
  window.addEventListener('hashchange', onChange)
  return () => window.removeEventListener('hashchange', onChange)
}

function currentPath(): string {
  const raw = window.location.hash.replace(/^#/, '')
  return raw === '' ? '/incidents' : raw
}

/** Current hash route as a path such as "/incidents/INC-A". Re-renders on navigation. */
export function useRoute(): string {
  return useSyncExternalStore(subscribe, currentPath, () => '/incidents')
}

export function navigate(path: string): void {
  window.location.hash = path
}
