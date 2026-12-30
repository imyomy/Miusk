import { useEffect, useRef } from 'react'
import { restoreFocus } from '@/lib/focus'

export function useFocusReturn(
  active: boolean,
  triggers: () => Array<Element | null | undefined>,
  restrictTo?: () => Array<Element | null | undefined>,
) {
  const wasActive = useRef(active)
  const triggersRef = useRef(triggers)
  triggersRef.current = triggers
  const restrictRef = useRef(restrictTo)
  restrictRef.current = restrictTo
  useEffect(() => {
    if (wasActive.current && !active) {
      wasActive.current = active
      const frame = requestAnimationFrame(() => {
        restoreFocus(triggersRef.current(), restrictRef.current?.() ?? [])
      })
      return () => cancelAnimationFrame(frame)
    }
    wasActive.current = active
  }, [active])
}
