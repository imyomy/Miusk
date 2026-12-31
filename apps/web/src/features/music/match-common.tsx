import { useQuery } from '@tanstack/react-query'
import type { MetadataValues, MatchPreview } from '@miusk/shared'
import ErrorIcon from '~icons/material-symbols/error-outline-rounded'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Empty, EmptyTitle } from '@/components/ui/empty'
import { SegmentedList, SegmentedListItem } from '@/components/ui/segmented-list'
import { callApi } from '@/api/client'
import { useImage } from '@/api/use-image'
import { ArtworkImage } from './artwork'
import { display, label, type MatchField } from './match-selection'

export const once = {
  gcTime: 0,
  staleTime: 'static',
  retry: false,
  refetchOnWindowFocus: false,
} as const

export function useMatchSources() {
  return useQuery({
    ...once,
    queryKey: ['online-match', 'providers'],
    queryFn: async () => {
      const { sources, settings } = await callApi((client) => client.scrape.listProviders(false))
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
  const image = useImage(handle ? { kind: 'match', id, handle, revision } : null)
  const className = small
    ? 'size-11 shrink-0 rounded-xl object-cover'
    : 'size-20 rounded-xl object-cover'

  if (!image.url) {
    return <ArtworkImage className={className} alt={image.failed ? '封面加载失败' : ''} />
  }
  return (
    <img
      draggable={false}
      alt={small ? '' : '在线封面'}
      loading="lazy"
      decoding="async"
      className={className}
      src={image.url}
      onError={image.onError}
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
