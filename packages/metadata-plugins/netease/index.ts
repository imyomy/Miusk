import { names, register, request, type Candidate } from '../sdk'

function api(path: string, form?: Record<string, string | number>) {
  const body =
    form &&
    Object.keys(form)
      .map((key) => key + '=' + encodeURIComponent(form[key]))
      .join('&')
  const result = request('https://music.163.com/api/' + path, body, 'application/x-www-form-urlencoded')
  if (result.code !== 200) throw Error('NetEase request failed')
  return result
}

function candidate(song: any): Candidate {
  const album = song.al || song.album
  const date = song.publishTime || album?.publishTime
  return {
    id: String(song.id),
    durationMs: song.dt || song.duration,
    ref: { albumId: String(album?.id || '') },
    coverUrl: album?.picUrl?.replace(/^http:/, 'https:'),
    tags: {
      title: song.name,
      artists: names(song.ar || song.artists),
      albumTitle: album?.name,
      trackNumber: Number(song.no),
      discNumber: Number(song.cd),
      releaseDate: date > 0 ? new Date(date + 28800000).toISOString().slice(0, 10) : undefined,
    },
  }
}

register({
  search({ keyword, page, pageSize }) {
    const result = api('cloudsearch/pc', {
      s: keyword,
      type: 1,
      offset: (page - 1) * pageSize,
      limit: pageSize,
    }).result
    if (result?.songCount === 0) return []
    if (!Array.isArray(result?.songs)) throw Error('Invalid NetEase search')
    return result.songs.filter((song: any) => song.id && song.name).map(candidate)
  },
  resolve({ id }) {
    const song = api('v3/song/detail', { c: JSON.stringify([{ id: Number(id) }]), ids: '[' + id + ']' })
      .songs?.[0]
    if (String(song?.id) !== id) throw Error('Missing NetEase detail')
    const { tags, ref, coverUrl } = candidate(song)
    if (/^[1-9]\d*$/.test(ref.albumId)) {
      try {
        const album = api('v1/album/' + ref.albumId).album
        if (String(album?.id) === ref.albumId) tags.albumArtists = names(album.artists)
      } catch {
        /* Song details are useful even without album credits. */
      }
    }
    return { tags, coverUrl }
  },
  lyrics({ id }) {
    return api('song/lyric/v1', { id, lv: -1, tv: -1, rv: -1, yv: -1 }).lrc?.lyric || null
  },
})
