import { useRef, useState } from 'react'
import EditIcon from '~icons/material-symbols/edit-rounded'
import { hasPermission, type ArtistDetailResponse, type TrackResponse, type UserProfileResponse } from '@miusk/shared'
import { Tooltip, TooltipPopup, TooltipTrigger } from '@/components/ui/tooltip'
import { getUserInitials } from '@/lib/format'
import { AddToPlaylistDialog } from './add-to-playlist-dialog'
import { ArtistAvatarDialog } from './artist-avatar-dialog'
import { ArtworkImage } from './artwork'
import { AlbumCard } from './catalog-cards'
import { EditProfileButton } from './entity-profile-dialog'
import { FavoriteButton } from './favorite-button'
import { TrackDetailDrawer } from './track-detail-drawer'
import { PlayButtons, SelectTracksButton, useTrackSelection } from './track-actions'
import { TrackTable } from './track-table'
import { useTaskLayer } from '@/hooks/task-history'
import { useFocusReturn } from '@/hooks/use-focus-return'

interface ArtistDetailPageProps {
  detail: ArtistDetailResponse
  user: UserProfileResponse
}

export function ArtistDetailPage({ detail, user }: ArtistDetailPageProps) {
  const { artist, albums, tracks } = detail
  const selection = useTrackSelection(artist.id)
  const canEdit = hasPermission(user, 'METADATA_EDIT')

  const [avatarDialogOpen, setAvatarDialogOpen] = useState(false)
  const [detailTrackId, setDetailTrackId] = useTaskLayer<string>('detail')
  const detailOpen = detailTrackId !== null
  const detailTrigger = useRef<HTMLElement | null>(null)
  const [playlistTrack, setPlaylistTrack] = useState<TrackResponse | null>(null)
  const [playlistDialogOpen, setPlaylistDialogOpen] = useState(false)

  const openTrackDetail = (trackId: string) => {
    detailTrigger.current = document.activeElement instanceof HTMLElement
      ? document.activeElement
      : null
    setDetailTrackId(trackId)
  }

  useFocusReturn(detailOpen, () => [detailTrigger.current])

  const openAddToPlaylist = (track: TrackResponse) => {
    setPlaylistTrack(track)
    setPlaylistDialogOpen(true)
  }

  return (
    <div className="flex flex-col gap-8">
      {/* 艺术家头部 */}
      <section className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-4 rounded-[24px] bg-card p-4 lg:flex lg:items-end lg:gap-6 lg:p-6">
        <div className="relative shrink-0">
          <ArtworkImage
            artworkId={artist.artworkId}
            fallbackText={getUserInitials(artist.name.split(/[（(]/)[0], artist.name)}
            className="size-20 font-medium text-2xl sm:size-28 lg:size-44 lg:text-5xl"
            kind="artist"
            priority
            shape="circle"
          />
          {canEdit && (
            <Tooltip>
              <TooltipTrigger
                aria-label="更换艺术家头像"
                className="absolute inset-0 flex cursor-pointer items-end justify-end rounded-full outline-none hover:bg-black/15 focus-visible:ring-2 focus-visible:ring-ring"
                onClick={() => setAvatarDialogOpen(true)}
              >
                <span className="m-1 grid size-7 place-items-center rounded-full bg-black/65 text-white sm:m-1.5 lg:size-9">
                  <EditIcon aria-hidden="true" className="size-4" />
                </span>
              </TooltipTrigger>
              <TooltipPopup>更换头像</TooltipPopup>
            </Tooltip>
          )}
        </div>

        <div className="contents lg:flex lg:min-w-0 lg:flex-1 lg:flex-col lg:gap-4">
          <div className="flex min-w-0 flex-col gap-1.5 wrap-anywhere">
            <h2 className="font-heading font-semibold text-xl leading-tight tracking-tight sm:text-2xl lg:text-3xl">
              {artist.name}
            </h2>
            <span className="text-muted-foreground text-sm tabular-nums">
              {artist.albumCount} 张专辑 · {artist.trackCount} 首曲目
            </span>
            {!!artist.aliases?.length && (
              <p className="text-muted-foreground text-sm">别名 · {artist.aliases.join(' / ')}</p>
            )}
            {artist.biography && (
              <p className="mt-1 line-clamp-4 max-w-3xl text-muted-foreground text-sm leading-relaxed">
                {artist.biography}
              </p>
            )}
          </div>

          <div className="@container col-span-full flex flex-wrap items-center gap-1 sm:gap-2">
            {!!tracks.length && <PlayButtons tracks={tracks} />}
            <FavoriteButton
              entityId={artist.id}
              entityType="ARTIST"
              label={artist.name}
              meta={{ artist }}
              className={tracks.length ? "@max-md:w-10 @max-md:px-0 @max-md:[&>span]:hidden" : undefined}
              showLabel
              size="default"
              variant="secondary"
            />
            {canEdit && <EditProfileButton kind="artists" id={artist.id} mbid={artist.musicbrainzId} />}
            {!!tracks.length && <SelectTracksButton selection={selection} />}
          </div>
        </div>
      </section>

      {/* 关联专辑 */}
      {albums.length > 0 && (
        <section className="flex flex-col gap-3">
          <div className="flex items-center justify-between gap-3">
            <h3 className="font-medium text-base text-primary">关联专辑</h3>
            <span className="text-muted-foreground text-xs tabular-nums">
              共 {albums.length} 张
            </span>
          </div>
          <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,max(9.5rem,calc(100%/7))),1fr))] gap-4 max-sm:grid-cols-2 max-sm:gap-2.5">
            {albums.map((album, index) => (
              <AlbumCard album={album} key={album.id} priority={index < 4} />
            ))}
          </div>
        </section>
      )}

      {/* 曲目列表 */}
      {tracks.length > 0 && (
        <section className="flex flex-col gap-3">
          <div className="flex items-center justify-between gap-3">
            <h3 className="font-medium text-base text-primary">相关曲目</h3>
            <span className="text-muted-foreground text-xs tabular-nums">
              共 {tracks.length} 首
            </span>
          </div>
          <TrackTable
            selection={selection}
            onAddToPlaylist={openAddToPlaylist}
            onInspectTrack={openTrackDetail}
            showArtist={false}
            showYear
            tracks={tracks}
          />
        </section>
      )}

      {canEdit && (
        <ArtistAvatarDialog
          artist={artist}
          onOpenChange={setAvatarDialogOpen}
          open={avatarDialogOpen}
        />
      )}

      <TrackDetailDrawer
        tracks={tracks}
        onOpenChange={open => { if (!open) setDetailTrackId(null) }}
        open={detailOpen}
        trackId={detailTrackId}
        user={user}
      />

      {playlistTrack && (
        <AddToPlaylistDialog
          onOpenChange={setPlaylistDialogOpen}
          open={playlistDialogOpen}
          title={playlistTrack.title}
          trackIds={[playlistTrack.id]}
          user={user}
        />
      )}
    </div>
  )
}
