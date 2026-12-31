import { useCallback, useMemo } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import type {
  AlbumResponse,
  ArtistResponse,
  FavoriteEntityType,
  FavoritesResponse,
  TrackResponse,
} from '@miusk/shared'
import { toastManager } from '@/components/ui/toast'
import { callApi, formatApiError, getApiClient } from '@/api/client'

export const FAVORITES_QUERY_KEY = ['favorites'] as const

const EMPTY_FAVORITES: FavoritesResponse = {
  artists: [],
  albums: [],
  tracks: [],
}

export interface ToggleFavoriteMeta {
  track?: TrackResponse
  album?: AlbumResponse
  artist?: ArtistResponse
}

export function useFavorites() {
  const queryClient = useQueryClient()

  const query = useQuery({
    queryKey: FAVORITES_QUERY_KEY,
    queryFn: (): Promise<FavoritesResponse> =>
      callApi((client) => client.collection.getFavorites()),
    staleTime: 30_000,
  })

  const favorites = query.data ?? EMPTY_FAVORITES

  const idSets = useMemo(
    () => ({
      TRACK: new Set(favorites.tracks.map((item) => item.id)),
      ALBUM: new Set(favorites.albums.map((item) => item.id)),
      ARTIST: new Set(favorites.artists.map((item) => item.id)),
    }),
    [favorites],
  )

  const isFavorited = useCallback(
    (entityType: FavoriteEntityType, entityId: string): boolean =>
      idSets[entityType].has(entityId),
    [idSets],
  )

  const toggleFavorite = useCallback(
    async (
      entityType: FavoriteEntityType,
      entityId: string,
      meta?: ToggleFavoriteMeta,
    ) => {
      const currentlyStarred = isFavorited(entityType, entityId)
      const previous = queryClient.getQueryData<FavoritesResponse>(
        FAVORITES_QUERY_KEY,
      )

      // Optimistic cache update.
      queryClient.setQueryData<FavoritesResponse>(
        FAVORITES_QUERY_KEY,
        (old) => {
          const base = old ?? EMPTY_FAVORITES
          if (entityType === 'TRACK') {
            return {
              ...base,
              tracks: currentlyStarred
                ? base.tracks.filter((item) => item.id !== entityId)
                : meta?.track
                  ? [
                      meta.track,
                      ...base.tracks.filter((item) => item.id !== entityId),
                    ]
                  : base.tracks,
            }
          }
          if (entityType === 'ALBUM') {
            return {
              ...base,
              albums: currentlyStarred
                ? base.albums.filter((item) => item.id !== entityId)
                : meta?.album
                  ? [
                      meta.album,
                      ...base.albums.filter((item) => item.id !== entityId),
                    ]
                  : base.albums,
            }
          }
          return {
            ...base,
            artists: currentlyStarred
              ? base.artists.filter((item) => item.id !== entityId)
              : meta?.artist
                ? [
                    meta.artist,
                    ...base.artists.filter((item) => item.id !== entityId),
                  ]
                : base.artists,
          }
        },
      )

      try {
        const client = await getApiClient()
        if (currentlyStarred) {
          await client.collection.unstarEntity({ entityType, entityId })
        } else {
          await client.collection.starEntity({ entityType, entityId })
        }
        if (!currentlyStarred && !meta?.track && !meta?.album && !meta?.artist) {
          void queryClient.invalidateQueries({ queryKey: FAVORITES_QUERY_KEY })
        }
        return true
      } catch (error) {
        if (previous) {
          queryClient.setQueryData(FAVORITES_QUERY_KEY, previous)
        }
        toastManager.add({
          title: currentlyStarred ? '取消收藏失败' : '收藏失败',
          description: formatApiError(error),
          type: 'error',
        })
        return false
      }
    },
    [isFavorited, queryClient],
  )

  return {
    favorites,
    isLoading: query.isLoading,
    isError: query.isError,
    error: query.error,
    isFetching: query.isFetching,
    isFavorited,
    toggleFavorite,
    refetch: query.refetch,
  }
}
