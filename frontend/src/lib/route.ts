import { useSyncExternalStore } from 'react'

function subscribe(onChange: () => void): () => void {
  window.addEventListener('hashchange', onChange)
  return () => window.removeEventListener('hashchange', onChange)
}

function currentPath(): string {
  const raw = window.location.hash.replace(/^#/, '')
  if (raw === '' || raw === '/' || !raw.startsWith('/')) {
    return '/'
  }
  return raw
}

/** Current hash route ("/" for landing, "/incidents..." for operator console). Re-renders on navigation. */
export function useRoute(): string {
  return useSyncExternalStore(subscribe, currentPath, () => '/')
}

export function navigate(path: string): void {
  window.location.hash = path
}
