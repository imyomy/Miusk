import { hasPermission } from '@miusk/shared'
import { Fragment, useMemo, useRef, useState } from 'react'
import { Link } from '@tanstack/react-router'
import type {
  AlbumDetailResponse,
  TrackResponse,
  UserProfileResponse,
} from '@miusk/shared'
import PlaylistAddIcon from '~icons/material-symbols/playlist-add-rounded'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Empty,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from '@/components/ui/empty'
import { TrackIcon } from '@/components/icons'
import { formatTotalDuration } from '@/lib/format'
import { AddToPlaylistDialog } from './add-to-playlist-dialog'
import { ArtworkImage } from './artwork'
import { EditProfileButton } from './entity-profile-dialog'
import { FavoriteButton } from './favorite-button'
import { TrackDetailDrawer } from './track-detail-drawer'
import { PlayButtons, SelectTracksButton, useTrackSelection } from './track-actions'
import { TrackTable } from './track-table'
import { useTaskLayer } from '@/hooks/task-history'
import { useFocusReturn } from '@/hooks/use-focus-return'

interface AlbumDetailPageProps {
  detail: AlbumDetailResponse
  user: UserProfileResponse
}

export function AlbumDetailPage({ detail, user }: AlbumDetailPageProps) {
  const { album, artists, genres, tracks } = detail
  const selection = useTrackSelection(album.id)

  const [detailTrackId, setDetailTrackId] = useTaskLayer<string>('detail')
  const detailOpen = detailTrackId !== null
  const detailTrigger = useRef<HTMLElement | null>(null)
  const [playlistTrackIds, setPlaylistTrackIds] = useState<string[]>([])
  const [playlistTitle, setPlaylistTitle] = useState<string | undefined>()
  const [playlistDialogOpen, setPlaylistDialogOpen] = useState(false)

  const discGroups = useMemo(() => {
    const groups = new Map<number, TrackResponse[]>()
    for (const track of tracks) {
      const disc = track.discNumber || 1
      const list = groups.get(disc)
      if (list) list.push(track)
      else groups.set(disc, [track])
    }
    return Array.from(groups.entries()).sort((a, b) => a[0] - b[0])
  }, [tracks])

  const hasMultipleDiscs = discGroups.length > 1 || album.discTotal > 1

  const openTrackDetail = (trackId: string) => {
    detailTrigger.current = document.activeElement instanceof HTMLElement
      ? document.activeElement
      : null
    setDetailTrackId(trackId)
  }

  useFocusReturn(detailOpen, () => [detailTrigger.current])

  const openAddTrackToPlaylist = (track: TrackResponse) => {
    setPlaylistTrackIds([track.id])
    setPlaylistTitle(track.title)
    setPlaylistDialogOpen(true)
  }

  const openAddAlbumToPlaylist = () => {
    setPlaylistTrackIds(tracks.map((track) => track.id))
    setPlaylistTitle(album.title)
    setPlaylistDialogOpen(true)
  }

  return (
    <div className="flex flex-col gap-6">
      {/* 专辑头图与操作区 */}
      <section className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-4 rounded-[24px] bg-card p-4 lg:flex lg:items-end lg:gap-6 lg:p-6">
        <ArtworkImage
          artworkId={album.artworkId}
          className="size-20 rounded-[18px] shadow-md/10 sm:size-28 lg:size-48"
          kind="album"
          priority
        />

        <div className="contents lg:flex lg:min-w-0 lg:flex-1 lg:flex-col lg:gap-4">
          <div className="flex min-w-0 flex-col gap-1.5 wrap-anywhere">
            <h2 className="font-heading font-semibold text-xl leading-tight tracking-tight sm:text-2xl lg:text-3xl">
              {album.title}
            </h2>
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-muted-foreground text-sm">
              {artists.length > 0 ? (
                <span>
                  {artists.map((artist, index) => (
                    <Fragment key={`${artist.artistId}-${index}`}>
                      {index > 0 && ' · '}
                      <Link
                        className="font-medium text-foreground hover:underline"
                        params={{ artistId: artist.artistId }}
                        to="/artists/$artistId"
                      >
                        {artist.name}
                      </Link>
                    </Fragment>
                  ))}
                </span>
              ) : album.primaryArtistId ? (
                <Link
                  className="font-medium text-foreground hover:underline"
                  params={{ artistId: album.primaryArtistId }}
                  to="/artists/$artistId"
                >
                  {album.displayArtist}
                </Link>
              ) : (
                <span className="font-medium text-foreground">
                  {album.displayArtist}
                </span>
              )}
              {(album.releaseDate || album.year) && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="tabular-nums">
                    {album.releaseDate ?? album.year}
                  </span>
                </>
              )}
              <span aria-hidden="true">·</span>
              <span className="tabular-nums">{album.trackCount} 首曲目</span>
              {album.totalDurationMs > 0 && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="tabular-nums">
                    {formatTotalDuration(album.totalDurationMs)}
                  </span>
                </>
              )}
            </div>

            {genres.length > 0 && (
              <div className="mt-1 flex flex-wrap gap-1.5">
                {genres.map((genre) => (
                  <Badge
                    key={genre.id}
                    render={
                      <Link search={{ genreId: genre.id }} to="/albums" />
                    }
                    size="sm"
                    variant="secondary"
                  >
                    {genre.name}
                  </Badge>
                ))}
              </div>
            )}
          </div>

          <div className="@container col-span-full flex flex-wrap items-center gap-1 sm:gap-2">
            <PlayButtons tracks={tracks} />
            {hasPermission(user, 'METADATA_EDIT') && <EditProfileButton kind="albums" id={album.id} mbid={album.musicbrainzReleaseId} />}
            {!!tracks.length && <SelectTracksButton selection={selection} />}
            <FavoriteButton
              entityId={album.id}
              entityType="ALBUM"
              label={album.title}
              meta={{ album }}
              className="@max-md:w-10 @max-md:px-0 @max-md:[&>span]:hidden"
              showLabel
              size="default"
              variant="secondary"
            />
            <Button
              disabled={tracks.length === 0}
              aria-label="添加到歌单"
              className="@max-md:w-10 @max-md:px-0"
              onClick={openAddAlbumToPlaylist}
              type="button"
              variant="secondary"
            >
              <PlaylistAddIcon aria-hidden="true" />
              <span className="hidden @md:inline">添加到歌单</span>
            </Button>
          </div>
        </div>
      </section>

      {/* 曲目列表 */}
      {tracks.length === 0 ? (
        <div className="rounded-[20px] bg-card">
          <Empty className="py-12">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <TrackIcon />
              </EmptyMedia>
              <EmptyTitle className="text-base">该专辑暂无曲目</EmptyTitle>
            </EmptyHeader>
          </Empty>
        </div>
      ) : hasMultipleDiscs ? (
        <div className="flex flex-col gap-6">
          {discGroups.map(([discNumber, discTracks]) => {
            const subtitle = discTracks.find((item) => item.discSubtitle)?.discSubtitle
            return (
              <section className="flex flex-col gap-2.5" key={discNumber}>
                <h3 className="px-1 font-medium text-muted-foreground text-sm">
                  第 {discNumber} 碟{subtitle ? ` · ${subtitle}` : ''}
                </h3>
                <TrackTable
                  selection={selection}
                  mode="trackNumber"
                  onAddToPlaylist={openAddTrackToPlaylist}
                  onInspectTrack={openTrackDetail}
                  queueTracks={tracks}
                  showArtist={album.isCompilation}
                  tracks={discTracks}
                />
              </section>
            )
          })}
        </div>
      ) : (
        <TrackTable
          selection={selection}
          mode="trackNumber"
          onAddToPlaylist={openAddTrackToPlaylist}
          onInspectTrack={openTrackDetail}
          queueTracks={tracks}
          showArtist={album.isCompilation}
          tracks={tracks}
        />
      )}

      <TrackDetailDrawer
        tracks={tracks}
        onOpenChange={open => { if (!open) setDetailTrackId(null) }}
        open={detailOpen}
        trackId={detailTrackId}
        user={user}
      />

      <AddToPlaylistDialog
        onOpenChange={setPlaylistDialogOpen}
        open={playlistDialogOpen}
        title={playlistTitle}
        trackIds={playlistTrackIds}
        user={user}
      />
    </div>
  )
}
