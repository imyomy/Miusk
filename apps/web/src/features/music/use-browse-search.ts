import { useEffect, useEffectEvent, useState } from 'react'
import { useSearchComposition } from '@/hooks/use-search-composition'

export function useBrowseSearch(
  query: string | undefined,
  submit: (q: string | undefined) => void,
) {
  const [value, setValue] = useState(query ?? '')
  const { composing, inputProps } = useSearchComposition()
  const submitQuery = useEffectEvent(submit)
  const syncQuery = useEffectEvent(() => {
    if (!composing) setValue(query ?? '')
  })

  useEffect(() => {
    syncQuery()
  }, [query])

  useEffect(() => {
    const trimmed = value.trim()
    if (composing || trimmed === (query ?? '').trim()) return
    const timer = window.setTimeout(() => submitQuery(trimmed || undefined), 300)
    return () => window.clearTimeout(timer)
  }, [composing, value, query])

  return { value, setValue, inputProps }
}
