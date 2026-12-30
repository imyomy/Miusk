import { createContext, useContext, useState, useSyncExternalStore } from 'react'
import type { ReactNode } from 'react'
import { useRouter } from '@tanstack/react-router'
import type { TrackResponse } from '@miusk/shared'
import type { TracksSearchParams } from '@/features/music/tracks-page'
import type { TrackSelectionState } from '@/features/music/track-selection'
import type { AlbumsSearchParams } from '@/features/music/albums-page'
import type { ArtistsSearchParams } from '@/features/music/artists-page'

declare module '@tanstack/react-router' {
  interface HistoryState {
    task?: { session: string; base: string; layers: Record<string, string> }
    resumeTracks?: boolean
    fromAlbums?: boolean
    fromArtists?: boolean
  }
}

export interface ListMemory<S> {
  search: S
  y: number
  focus?: { id: string | null; index: number; pending: boolean }
}

export interface TracksMemory extends ListMemory<TracksSearchParams> {
  selection: TrackSelectionState | null
  pageIds?: Record<string, string[]>
}

export interface BrowseSession {
  id: string
  tracks?: TracksMemory
  albums?: ListMemory<AlbumsSearchParams>
  artists?: ListMemory<ArtistsSearchParams>
  batchTracks?: Record<string, TrackResponse[]>
}

const Session = createContext<BrowseSession | null>(null)
export function TaskHistory({ children }: { children: ReactNode }) {
  const [session] = useState<BrowseSession>(() => ({
    id: Math.random().toString(36).slice(2),
  }))
  return <Session.Provider value={session}>{children}</Session.Provider>
}

export function useBrowseSession() {
  return useContext(Session)
}

const noopSubscribe = () => () => {}

// History holds only object IDs and layer names. A new login or reload cannot
// revive a previous session's editor, even via Forward.
export function useTaskLayer<T extends string = string>(name: string) {
  const session = useBrowseSession()
  const router = useRouter()
  const history = router?.history
  const [local, setLocal] = useState<T | null>(null)
  const state = useSyncExternalStore(
    session && history ? history.subscribe : noopSubscribe,
    () => (session && history ? history.location.state : undefined),
    () => undefined,
  )
  const task = state?.task?.session === session?.id ? state?.task : undefined
  const value = session
    ? ((task?.layers[name] ?? null) as T | null)
    : local

  function change(next: T | null) {
    if (next === value) return
    if (!session) {
      setLocal(next)
      return
    }
    if (!history) return
    if (next === null) {
      if (task?.layers[name]) history.back()
      return
    }
    const location = history.location
    const prior = location.state
    const existing = prior.task?.session === session.id ? prior.task : undefined
    const nextState = {
      ...location.state,
      task: {
        session: session.id,
        base: existing?.base ?? prior.__TSR_key ?? location.href,
        layers: { ...existing?.layers, [name]: next },
      },
    }
    void router.navigate({
      href: location.href,
      replace: value !== null,
      resetScroll: false,
      state: nextState,
    })
  }
  return [value, change] as const
}

export function hasSearchValues(search: object | undefined) {
  if (!search) return false
  return Object.values(search).some(
    (value) => value !== undefined && value !== null && value !== '',
  )
}
