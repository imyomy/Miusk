import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useServerFn } from '@tanstack/react-start'
import { formatLibraryError, type MetadataValues, type MatchPreview } from '@miusk/shared'
import ErrorIcon from '~icons/material-symbols/error-outline-rounded'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Empty, EmptyTitle } from '@/components/ui/empty'
import { SegmentedList, SegmentedListItem } from '@/components/ui/segmented-list'
import type { ApiResult } from '@/server/authed-ktor'
import { listProvidersFn } from '@/server/scrape.functions'
import { ArtworkImage } from './artwork'
import { display, label, type MatchField } from './match-selection'

export function unwrap<T>(response: ApiResult<T>) {
  if (!response.ok) throw Error(formatLibraryError(response.error))
  return response.data
}

export const once = {
  gcTime: 0,
  staleTime: 'static',
  retry: false,
  refetchOnWindowFocus: false,
} as const

export function useMatchSources() {
  const list = useServerFn(listProvidersFn)
  return useQuery({
    ...once,
    queryKey: ['online-match', 'providers'],
    queryFn: async () => {
      const { sources, settings } = unwrap(await list({ data: { manage: false } }))
      return sources.sort(
        (a, b) => Number(b.id === settings.defaultId) - Number(a.id === settings.defaultId),
      )
    },
  })
}

export function MatchError({
  message,
  retry,
  retryLabel = '重试',
  retryDisabled = false,
}: {
  message: string
  retry?: () => void
  retryLabel?: string
  retryDisabled?: boolean
}) {
  return (
    <Alert variant="error">
      <ErrorIcon />
      <AlertDescription>
        <div className="flex items-center justify-between gap-2">
          {message}
          {retry && (
            <Button disabled={retryDisabled} size="xs" variant="ghost" onClick={retry}>
              {retryLabel}
            </Button>
          )}
        </div>
      </AlertDescription>
    </Alert>
  )
}

export function NoSources() {
  return (
    <Empty>
      <EmptyTitle>暂无可用来源</EmptyTitle>请管理员在「曲库目录 → 在线元数据」安装并启用插件。
    </Empty>
  )
}

export function MatchCover({
  id,
  revision,
  handle,
  small,
}: {
  id: string
  revision: number
  handle?: string
  small?: boolean
}) {
  const [failed, setFailed] = useState<string>()
  const className = small
    ? 'size-11 shrink-0 rounded-xl object-cover'
    : 'size-20 rounded-xl object-cover'
  if (!handle || failed === handle)
    return <ArtworkImage className={className} alt={failed ? '封面加载失败' : ''} />
  return (
    <img draggable={false}
      alt={small ? '' : '在线封面'}
      loading="lazy"
      decoding="async"
      className={className}
      src={`/api/match-cover/${id}/${handle}?revision=${revision}`}
      onError={() => setFailed(handle)}
    />
  )
}

export function MatchChanges({
  before,
  changes,
  media,
}: {
  before: MetadataValues
  changes: MatchPreview['changes']
  media: (key: 'artworkId' | 'lyrics') => React.ReactNode
}) {
  return (
    <SegmentedList>
      {(Object.keys(changes) as MatchField[]).map((key) => (
        <SegmentedListItem
          key={key}
          title={label(key)}
          description={
            key === 'artworkId' || key === 'lyrics' ? (
              media(key)
            ) : (
              <span className="block [overflow-wrap:anywhere]">
                {display(before[key]) || '空'} →{' '}
                <span className="text-foreground">{display(changes[key])}</span>
              </span>
            )
          }
        />
      ))}
    </SegmentedList>
  )
}
