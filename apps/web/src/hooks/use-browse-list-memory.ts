import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { hasSearchValues, useBrowseSession } from './task-history'
import type { ListMemory } from './task-history'

export function useBrowseListMemory<S extends object>(
  kind: 'albums' | 'artists',
  search: S,
  applySearch: (search: S) => void,
) {
  const session = useBrowseSession()
  const memory: ListMemory<S> | undefined = session
    ? kind === 'albums'
      ? (session.albums ??= { search: {} as S, y: 0 }) as ListMemory<S>
      : (session.artists ??= { search: {} as S, y: 0 }) as ListMemory<S>
    : undefined
  const explicit = hasSearchValues(search)
  const [restoring, setRestoring] = useState(
    Boolean(memory && !explicit && hasSearchValues(memory.search)),
  )
  const initialY = useRef<number | null>(
    !explicit && memory ? memory.y : null,
  )
  const routePath = useRef(
    typeof window === 'undefined' ? '' : window.location.pathname,
  )
  const applyRef = useRef(applySearch)
  applyRef.current = applySearch

  useLayoutEffect(() => {
    if (restoring && memory) applyRef.current(memory.search)
  }, [restoring, memory])

  useEffect(() => {
    if (restoring && hasSearchValues(search)) setRestoring(false)
  }, [restoring, search])

  useEffect(() => {
    if (!memory || restoring) return
    memory.search = search
  }, [memory, restoring, search])

  useEffect(() => {
    if (!memory || restoring) return
    const save = () => {
      if (window.location.pathname === routePath.current) {
        memory.y = window.scrollY
      }
    }
    window.addEventListener('scroll', save, { passive: true })
    return () => window.removeEventListener('scroll', save)
  }, [memory, restoring])

  useEffect(() => {
    if (restoring || !memory || initialY.current === null) return
    const y = initialY.current
    let second = 0
    const first = requestAnimationFrame(() => {
      second = requestAnimationFrame(() => {
        initialY.current = null
        window.scrollTo(0, y)
      })
    })
    return () => {
      cancelAnimationFrame(first)
      cancelAnimationFrame(second)
    }
  }, [restoring, memory])

  return { memory, restoring }
}
