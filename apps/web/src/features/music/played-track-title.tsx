import type { TrackResponse } from '@miusk/shared'
import PauseIcon from '~icons/material-symbols/pause-rounded'
import PlayIcon from '~icons/material-symbols/play-arrow-rounded'
import { usePlayer } from '@/features/player/player-context'
import { cn } from '@/lib/utils'
import { ArtworkImage } from './artwork'

export function PlayedTrackTitle({
  track,
  albumTitle,
  queue,
  onSelectTrack,
}: {
  track: TrackResponse
  albumTitle?: string | null
  queue: TrackResponse[]
  onSelectTrack: (trackId: string, queue: TrackResponse[]) => void
}) {
  const { currentTrack, isPlaying, playTrack, togglePlay } = usePlayer()
  const isCurrent = currentTrack?.id === track.id
  const isCurrentPlaying = isCurrent && isPlaying
  const subtitle = albumTitle ? `${track.displayArtist} · ${albumTitle}` : track.displayArtist

  return (
    <span className="flex min-w-0 items-center gap-3">
      <button
        aria-label={isCurrentPlaying ? `暂停「${track.title}」` : `播放「${track.title}」`}
        className="relative block size-10 shrink-0 cursor-pointer overflow-hidden rounded-[10px] outline-none focus-visible:ring-2 focus-visible:ring-ring"
        onClick={() => {
          if (isCurrent) togglePlay()
          else playTrack(track, queue)
        }}
        type="button"
      >
        <ArtworkImage
          artworkId={track.artworkId}
          className="size-10 rounded-[10px]"
          kind="track"
          thumbnail
        />
        <span
          aria-hidden="true"
          className={cn(
            'absolute inset-0 flex items-center justify-center bg-black/45 text-white transition-opacity',
            isCurrent
              ? 'opacity-100'
              : 'opacity-0 group-focus-within:opacity-100 group-hover:opacity-100',
          )}
        >
          {isCurrentPlaying ? <PauseIcon className="size-5" /> : <PlayIcon className="size-5" />}
        </span>
      </button>
      <button
        className="flex min-w-0 flex-1 cursor-pointer flex-col gap-0.5 rounded-lg text-start outline-none focus-visible:ring-2 focus-visible:ring-ring"
        onClick={() => onSelectTrack(track.id, queue)}
        type="button"
      >
        <span
          className={cn(
            'max-w-full truncate font-medium text-sm hover:underline',
            isCurrent && 'text-primary',
          )}
          title={track.title}
        >
          {track.title}
        </span>
        <span
          className="max-w-full truncate font-normal text-muted-foreground text-xs"
          title={subtitle}
        >
          {subtitle}
        </span>
      </button>
    </span>
  )
}
