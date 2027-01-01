import { useRef, useState } from 'react'
import { Link, useNavigate, useRouter } from '@tanstack/react-router'
import type {
  PlaylistResponse,
  TrackResponse,
  UserProfileResponse,
} from '@miusk/shared'
import AddIcon from '~icons/material-symbols/add-rounded'
import DeleteOutlineIcon from '~icons/material-symbols/delete-outline-rounded'
import EditOutlineIcon from '~icons/material-symbols/edit-outline-rounded'
import FavoriteOutlineIcon from '~icons/material-symbols/favorite-outline-rounded'
import LockOutlineIcon from '~icons/material-symbols/lock-outline'
import MoreHorizIcon from '~icons/material-symbols/more-horiz'
import PlayIcon from '~icons/material-symbols/play-arrow-rounded'
import PlaylistPlayIcon from '~icons/material-symbols/playlist-play-rounded'
import PublicIcon from '~icons/material-symbols/public'
import { PlaylistIcon } from '@/components/icons'
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  ConnectedButtonGroup,
  ConnectedButtonGroupItem,
} from '@/components/ui/button-group'
import {
  Empty,
  EmptyContent,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from '@/components/ui/empty'
import {
  Menu,
  MenuItem,
  MenuPopup,
  MenuSeparator,
  MenuTrigger,
} from '@/components/ui/menu'
import {
  ContextMenu,
  ContextMenuGroup,
  ContextMenuGroupLabel,
  ContextMenuItem,
  ContextMenuPopup,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from '@/components/ui/context-menu'
import { toastManager } from '@/components/ui/toast'
import { usePlayer } from '@/features/player/player-context'
import { formatTotalDuration } from '@/lib/format'
import { formatApiError, getApiClient } from '@/api/client'
import { AddToPlaylistDialog } from './add-to-playlist-dialog'
import { ArtworkImage } from './artwork'
import { AlbumCard, ArtistGrid } from './catalog-cards'
import { PlaylistFormDialog } from './playlist-form-dialog'
import { TrackDetailDrawer } from './track-detail-drawer'
import { useTaskLayer } from '@/hooks/task-history'
import { useFocusReturn } from '@/hooks/use-focus-return'
import { PlayButtons, SelectTracksButton, useTrackSelection } from './track-actions'
import { TrackTable } from './track-table'
import { FavoritesError } from './favorites-error'
import { useFavorites } from './use-favorites'

export type PlaylistsTab = 'playlists' | 'favorites'

interface PlaylistsPageProps {
  playlists: PlaylistResponse[]
  tab: PlaylistsTab
  user: UserProfileResponse
}

export function PlaylistsPage({ playlists, tab, user }: PlaylistsPageProps) {
  const navigate = useNavigate({ from: '/playlists/' })
  const router = useRouter()
  const selection = useTrackSelection(tab)
  const { playQueue } = usePlayer()
  const favoritesQuery = useFavorites()
  const { favorites, isLoading: favoritesLoading, isError } = favoritesQuery


  const [formOpen, setFormOpen] = useState(false)
  const [editingPlaylist, setEditingPlaylist] =
    useState<PlaylistResponse | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<PlaylistResponse | null>(
    null,
  )
  const [deleteOpen, setDeleteOpen] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [loadingPlayId, setLoadingPlayId] = useState<string | null>(null)

  const [detailTrackId, setDetailTrackId] = useTaskLayer<string>('detail')
  const detailOpen = detailTrackId !== null
  const detailTrigger = useRef<HTMLElement | null>(null)
  useFocusReturn(detailOpen, () => [detailTrigger.current])
  const [playlistTrack, setPlaylistTrack] = useState<TrackResponse | null>(null)
  const [addToPlaylistOpen, setAddToPlaylistOpen] = useState(false)

  const handleTabChange = (nextTab: PlaylistsTab) => {
    void navigate({
      search: nextTab === 'playlists' ? {} : { tab: nextTab },
      replace: true,
    })
  }

  const openCreateDialog = () => {
    setEditingPlaylist(null)
    setFormOpen(true)
  }

  const openEditDialog = (playlist: PlaylistResponse) => {
    setEditingPlaylist(playlist)
    setFormOpen(true)
  }

  const openDeleteDialog = (playlist: PlaylistResponse) => {
    setDeleteTarget(playlist)
    setDeleteOpen(true)
  }

  const quickPlay = async (playlist: PlaylistResponse) => {
    if (loadingPlayId) return
    setLoadingPlayId(playlist.id)
    try {
      const client = await getApiClient()
      const detail = await client.collection.getPlaylistDetail(playlist.id)
      if (detail.tracks.length === 0) {
        toastManager.add({ title: '该歌单暂无曲目', type: 'info' })
        return
      }
      playQueue(detail.tracks, 0)
    } catch (error) {
      toastManager.add({
        title: '播放失败',
        description: formatApiError(error),
        type: 'error',
      })
    } finally {
      setLoadingPlayId(null)
    }
  }

  const handleQuickPlay = (
    event: React.MouseEvent<HTMLButtonElement>,
    playlist: PlaylistResponse,
  ) => {
    event.preventDefault()
    event.stopPropagation()
    void quickPlay(playlist)
  }

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return
    setDeleting(true)
    try {
      const client = await getApiClient()
      await client.collection.deletePlaylist(deleteTarget.id)
      setDeleteOpen(false)
      toastManager.add({
        title: `已删除歌单「${deleteTarget.name}」`,
        type: 'success',
      })
      await router.invalidate()
    } catch (error) {
      toastManager.add({
        title: '删除歌单失败',
        description: formatApiError(error),
        type: 'error',
      })
    } finally {
      setDeleting(false)
    }
  }

  const hasAnyFavorite =
    favorites.tracks.length > 0 ||
    favorites.albums.length > 0 ||
    favorites.artists.length > 0

  return (
    <div className="flex flex-col gap-6">
      {/* 顶部切换栏 */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <ConnectedButtonGroup<PlaylistsTab>
          aria-label="歌单与收藏"
          onValueChange={handleTabChange}
          value={tab}
        >
          <ConnectedButtonGroupItem value="playlists">
            歌单
          </ConnectedButtonGroupItem>
          <ConnectedButtonGroupItem value="favorites">
            我的收藏
          </ConnectedButtonGroupItem>
        </ConnectedButtonGroup>

        {tab === 'playlists' && (
          <div className="flex items-center gap-3">
            {playlists.length > 0 && (
              <span className="text-muted-foreground text-xs tabular-nums">
                共 {playlists.length} 个歌单
              </span>
            )}
            <Button onClick={openCreateDialog} size="sm" type="button">
              <AddIcon aria-hidden="true" />
              新建歌单
            </Button>
          </div>
        )}
      </div>

      {/* 歌单列表 */}
      {tab === 'playlists' &&
        (playlists.length === 0 ? (
          <div className="rounded-[20px] bg-card">
            <Empty className="py-14 md:py-16">
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <PlaylistIcon />
                </EmptyMedia>
                <EmptyTitle className="text-base">尚未创建歌单</EmptyTitle>
              </EmptyHeader>
              <EmptyContent>
                <Button onClick={openCreateDialog} size="sm" type="button">
                  <AddIcon aria-hidden="true" />
                  新建歌单
                </Button>
              </EmptyContent>
            </Empty>
          </div>
        ) : (
          <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,12rem),1fr))] gap-4 max-sm:grid-cols-2 max-sm:gap-2.5">
            {playlists.map((playlist) => {
              const canManage =
                playlist.ownerUserId === user.id || user.role === 'ADMIN'
              return (
                <ContextMenu key={playlist.id}>
                  <ContextMenuTrigger
                    render={
                      <div className="group flex flex-col gap-2.5 rounded-[20px] bg-card p-2.5 transition-[background-color,border-radius] duration-250 ease-spring hover:bg-[color-mix(in_srgb,var(--card),var(--foreground)_3%)]" />
                    }
                  >
                    <div className="relative aspect-square w-full overflow-hidden rounded-[14px]">
                      <Link
                        aria-label={`打开歌单「${playlist.name}」`}
                        className="block size-full outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
                        params={{ playlistId: playlist.id }}
                        to="/playlists/$playlistId"
                      >
                        <ArtworkImage
                          artworkId={playlist.coverArtId}
                          className="size-full rounded-[14px]"
                          kind="playlist"
                          size={384}
                        />
                      </Link>

                      <Button
                        aria-label={`播放歌单「${playlist.name}」`}
                        className="absolute end-2 bottom-2 shadow-lg/20 [@media(hover:hover)_and_(pointer:fine)]:pointer-events-none [@media(hover:hover)_and_(pointer:fine)]:opacity-0 group-hover:pointer-events-auto group-focus-within:pointer-events-auto transition-[opacity,translate,border-radius] duration-200 group-focus-within:translate-y-0 group-focus-within:opacity-100 group-hover:translate-y-0 group-hover:opacity-100"
                        disabled={playlist.songCount === 0}
                        loading={loadingPlayId === playlist.id}
                        onClick={(event) => handleQuickPlay(event, playlist)}
                        size="icon-sm"
                        type="button"
                      >
                        <PlayIcon aria-hidden="true" />
                      </Button>
                    </div>

                    <div className="flex min-w-0 items-start justify-between gap-2 px-1 pb-0.5">
                      <div className="flex min-w-0 flex-1 flex-col gap-1">
                        <Link
                          className="truncate font-medium text-foreground text-sm outline-none hover:underline focus-visible:underline"
                          params={{ playlistId: playlist.id }}
                          title={playlist.name}
                          to="/playlists/$playlistId"
                        >
                          {playlist.name}
                        </Link>
                        <div className="flex flex-wrap items-center gap-x-1.5 text-muted-foreground text-xs tabular-nums">
                          <span>{playlist.songCount} 首</span>
                          {playlist.totalDurationMs > 0 && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span>
                                {formatTotalDuration(playlist.totalDurationMs)}
                              </span>
                            </>
                          )}
                        </div>
                        <div className="flex items-center gap-1.5 pt-0.5">
                          <Badge size="sm" variant="secondary">
                            {playlist.isPublic ? (
                              <PublicIcon aria-hidden="true" className="size-3" />
                            ) : (
                              <LockOutlineIcon
                                aria-hidden="true"
                                className="size-3"
                              />
                            )}
                            {playlist.isPublic ? '公开' : '私密'}
                          </Badge>
                          {!canManage && (
                            <span className="truncate text-muted-foreground text-xs">
                              {playlist.ownerUsername}
                            </span>
                          )}
                        </div>
                      </div>

                      {canManage && (
                        <Menu>
                          <MenuTrigger
                            render={
                              <Button
                                aria-label={`「${playlist.name}」更多操作`}
                                size="icon-xs"
                                type="button"
                                variant="ghost"
                              />
                            }
                          >
                            <MoreHorizIcon aria-hidden="true" />
                          </MenuTrigger>
                          <MenuPopup align="end">
                            <MenuItem onClick={() => openEditDialog(playlist)}>
                              <EditOutlineIcon aria-hidden="true" />
                              编辑歌单
                            </MenuItem>
                            <MenuSeparator />
                            <MenuItem
                              onClick={() => openDeleteDialog(playlist)}
                              variant="destructive"
                            >
                              <DeleteOutlineIcon aria-hidden="true" />
                              删除歌单
                            </MenuItem>
                          </MenuPopup>
                        </Menu>
                      )}
                    </div>
                  </ContextMenuTrigger>
                  <ContextMenuPopup>
                    <ContextMenuGroup>
                      <ContextMenuGroupLabel className="max-w-full truncate">
                        {playlist.name}
                      </ContextMenuGroupLabel>
                    </ContextMenuGroup>
                    <ContextMenuItem
                      disabled={playlist.songCount === 0}
                      onClick={() => void quickPlay(playlist)}
                    >
                      <PlayIcon aria-hidden="true" />
                      播放歌单
                    </ContextMenuItem>
                    <ContextMenuItem
                      onClick={() =>
                        void navigate({
                          to: '/playlists/$playlistId',
                          params: { playlistId: playlist.id },
                        })
                      }
                    >
                      <PlaylistPlayIcon aria-hidden="true" />
                      打开歌单
                    </ContextMenuItem>
                    {canManage && (
                      <>
                        <ContextMenuSeparator />
                        <ContextMenuItem onClick={() => openEditDialog(playlist)}>
                          <EditOutlineIcon aria-hidden="true" />
                          编辑歌单
                        </ContextMenuItem>
                        <ContextMenuItem
                          onClick={() => openDeleteDialog(playlist)}
                          variant="destructive"
                        >
                          <DeleteOutlineIcon aria-hidden="true" />
                          删除歌单
                        </ContextMenuItem>
                      </>
                    )}
                  </ContextMenuPopup>
                </ContextMenu>
              )
            })}
          </div>
        ))}

      {/* 我的收藏 */}
      {tab === 'favorites' &&
        (isError ? (
          <FavoritesError {...favoritesQuery} />
        ) : favoritesLoading ? (
          <div className="rounded-[20px] bg-card py-16 text-center text-muted-foreground text-sm">
            正在加载收藏…
          </div>
        ) : !hasAnyFavorite ? (
          <div className="rounded-[20px] bg-card">
            <Empty className="py-14 md:py-16">
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <FavoriteOutlineIcon aria-hidden="true" />
                </EmptyMedia>
                <EmptyTitle className="text-base">暂无收藏内容</EmptyTitle>
              </EmptyHeader>
              <EmptyContent>
                <Button
                  render={<Link to="/albums" />}
                  size="sm"
                  variant="secondary"
                >
                  浏览专辑
                </Button>
              </EmptyContent>
            </Empty>
          </div>
        ) : (
          <div className="flex flex-col gap-8">
            {favorites.tracks.length > 0 && (
              <section className="flex flex-col gap-3">
                <div className="@container flex flex-wrap items-center justify-between gap-2">
                  <h2 className="font-medium text-base text-primary">
                    收藏<span className="hidden @xs:inline">的曲目</span>（{favorites.tracks.length}）
                  </h2>
                  <div className="flex items-center gap-1 @md:gap-3">
                    <SelectTracksButton selection={selection} />
                    <PlayButtons compact tracks={favorites.tracks} />
                  </div>
                </div>
                <TrackTable
                  selection={selection}
                  onAddToPlaylist={(track) => {
                    setPlaylistTrack(track)
                    setAddToPlaylistOpen(true)
                  }}
                  onInspectTrack={(trackId) => {
                    detailTrigger.current = document.activeElement instanceof HTMLElement
                      ? document.activeElement
                      : null
                    setDetailTrackId(trackId)
                  }}
                  tracks={favorites.tracks}
                />
              </section>
            )}

            {favorites.albums.length > 0 && (
              <section className="flex flex-col gap-3">
                <h2 className="font-medium text-base text-primary">
                  收藏的专辑（{favorites.albums.length}）
                </h2>
                <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,max(9.5rem,calc(100%/7))),1fr))] gap-4 max-sm:grid-cols-2 max-sm:gap-2.5">
                  {favorites.albums.map((album) => (
                    <AlbumCard album={album} key={album.id} />
                  ))}
                </div>
              </section>
            )}

            {favorites.artists.length > 0 && (
              <section className="flex flex-col gap-3">
                <h2 className="font-medium text-base text-primary">
                  收藏的艺术家（{favorites.artists.length}）
                </h2>
                <ArtistGrid artists={favorites.artists} />
              </section>
            )}
          </div>
        ))}

      <PlaylistFormDialog
        onOpenChange={setFormOpen}
        onSaved={(detail) => {
          toastManager.add({
            title: editingPlaylist
              ? `已更新「${detail.playlist.name}」`
              : `已创建「${detail.playlist.name}」`,
            type: 'success',
          })
          void router.invalidate()
        }}
        open={formOpen}
        playlist={editingPlaylist}
      />

      <AlertDialog onOpenChange={setDeleteOpen} open={deleteOpen}>
        <AlertDialogPopup>
          <AlertDialogHeader>
            <AlertDialogTitle>
              删除歌单「{deleteTarget?.name}」？
            </AlertDialogTitle>
            <AlertDialogDescription>
              删除后该歌单将被永久移除，无法撤销。曲库中的音频文件不受影响。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogClose render={<Button type="button" variant="ghost" />}>
              取消
            </AlertDialogClose>
            <Button
              loading={deleting}
              onClick={handleConfirmDelete}
              type="button"
              variant="destructive"
            >
              确认删除
            </Button>
          </AlertDialogFooter>
        </AlertDialogPopup>
      </AlertDialog>

      <TrackDetailDrawer
        tracks={favorites.tracks}
        onOpenChange={open => { if (!open) setDetailTrackId(null) }}
        open={detailOpen}
        trackId={detailTrackId}
        user={user}
      />

      {playlistTrack && (
        <AddToPlaylistDialog
          onOpenChange={setAddToPlaylistOpen}
          open={addToPlaylistOpen}
          title={playlistTrack.title}
          trackIds={[playlistTrack.id]}
          user={user}
        />
      )}
    </div>
  )
}
