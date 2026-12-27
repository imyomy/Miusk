import { names, register, request, decode, type Candidate } from '../sdk'

const referer = 'https://y.qq.com/'
function rpc(calls: object) {
  const result = request(
    'https://u.y.qq.com/cgi-bin/musicu.fcg',
    JSON.stringify(calls),
    'application/json',
    referer,
  )
  if (result.code !== 0) throw Error('QQ request failed')
  return result
}

register({
  search({ keyword, page, pageSize }) {
    const root = request(
      'https://shc.y.qq.com/soso/fcgi-bin/client_search_cp?format=json&aggr=1&cr=1&new_json=1&w=' +
        encodeURIComponent(keyword) +
        '&n=' +
        pageSize +
        '&p=' +
        page,
      '',
      '',
      referer,
    )
    const list = root.data?.song?.list
    if (root.code !== 0 || !Array.isArray(list)) throw Error('Invalid QQ search')
    const seen = new Set<string>()
    const versions = list.concat(list.flatMap((s) => s.grp || []))
    return versions
      .filter((song) => {
        if (!song?.id || !song.title || seen.has(String(song.id))) return false
        seen.add(String(song.id))
        return true
      })
      .slice(0, pageSize)
      .map((song): Candidate => {
        const albumMid = song.album?.mid || ''
        const image = albumMid
          ? 'T002R800x800M000' + albumMid
          : song.vs?.[1]
            ? 'T062R800x800M000' + song.vs[1]
            : ''
        return {
          id: String(song.id),
          durationMs: song.interval * 1000,
          ref: { mid: song.mid || '', albumMid },
          coverUrl: image ? 'https://y.gtimg.cn/music/photo_new/' + image + '.jpg' : undefined,
          tags: {
            title: song.title,
            artists: names(song.singer),
            albumTitle: song.album?.name,
            trackNumber: song.index_album,
            discNumber: Number.isInteger(song.index_cd) ? song.index_cd + 1 : undefined,
            releaseDate: song.time_public,
            comment: song.subtitle || song.desc,
          },
        }
      })
  },
  resolve({ ref }) {
    if (!ref.mid && !ref.albumMid) return { tags: {} }
    const response = rpc({
      song: ref.mid
        ? {
            module: 'music.pf_song_detail_svr',
            method: 'get_song_detail_yqq',
            param: { song_type: 0, song_mid: ref.mid },
          }
        : undefined,
      album: ref.albumMid
        ? {
            module: 'music.musichallAlbum.AlbumInfoServer',
            method: 'GetAlbumDetail',
            param: { albumMid: ref.albumMid },
          }
        : undefined,
    })
    return {
      tags: {
        genres: response.song?.data?.info?.genre?.content?.map((row: { value: string }) => row.value),
        albumArtists: names(response.album?.data?.singer?.singerList),
      },
    }
  },
  lyrics({ id }) {
    const part = rpc({
      lyric: {
        module: 'music.musichallSong.PlayLyricInfo',
        method: 'GetPlayLyricInfo',
        param: { songID: Number(id) },
      },
    }).lyric
    if (part?.code !== 0 || part.data?.crypt) throw Error('Unsupported QQ lyrics')
    return part.data?.lyric ? decode(part.data.lyric) : null
  },
})
