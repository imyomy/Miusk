import { expect, test } from 'bun:test'
import { join } from 'node:path'
import type { AuthResponse } from '@miusk/shared'
import { MiuskApiError, connectMiuskServer, type ProbeFetch } from '../src/index'

function resolveSmokeTarget(): string | null {
  if (process.env.MIUSK_SMOKE_ISOLATED !== '1') return null
  const raw = process.env.MIUSK_SMOKE_URL
  if (!raw) return null
  try {
    const url = new URL(raw)
    if (url.protocol !== 'http:' || !url.port) return null
    if (
      url.hostname !== '127.0.0.1' &&
      url.hostname !== 'localhost' &&
      url.hostname !== '[::1]'
    ) {
      return null
    }
    if (url.username || url.password || (url.pathname !== '/' && url.pathname !== '')) return null
    return url.origin
  } catch {
    return null
  }
}

const smokeUrl = resolveSmokeTarget()
const smokeTest = smokeUrl ? test : test.skip

interface RecordedCall {
  path: string
  method: string
  authorization: string | null
  body: unknown
  credentials: RequestCredentials | undefined
  redirect: RequestRedirect | undefined
}

smokeTest(
  'probes, logs in, refreshes, maps errors and revokes sessions against a real Ktor server',
  async () => {
    const baseUrl = smokeUrl!
    let clockOffset = 0
    let forceUnauthorizedOnce = false
    const calls: RecordedCall[] = []
    const fetchImpl: ProbeFetch = async (url, init) => {
      const headers = (init.headers ?? {}) as Record<string, string>
      const authorization =
        headers.Authorization ?? headers.authorization ?? null
      let body: unknown
      if (typeof init.body === 'string') {
        body = JSON.parse(init.body)
      }
      const path = new URL(url).pathname
      calls.push({
        path,
        method: init.method ?? 'GET',
        authorization,
        body,
        credentials: init.credentials,
        redirect: init.redirect,
      })
      if (forceUnauthorizedOnce && path === '/api/v1/auth/me') {
        forceUnauthorizedOnce = false
        return await fetch(url, {
          ...init,
          headers: { ...headers, Authorization: 'Bearer invalid-smoke-token' },
        })
      }
      return await fetch(url, init)
    }

    const deviceId = crypto.randomUUID()
    const username = `smoke_${crypto.randomUUID().slice(0, 8)}`
    const password = `Smoke-${crypto.randomUUID()}`

    const registerResponse = await fetch(`${baseUrl}/api/v1/auth/register`, {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password, deviceId }),
    })
    expect(registerResponse.status).toBe(201)
    const registered = (await registerResponse.json()) as AuthResponse
    const registrationLogout = await fetch(`${baseUrl}/api/v1/auth/logout`, {
      method: 'POST',
      headers: { Accept: 'application/json', Authorization: `Bearer ${registered.accessToken}` },
    })
    expect(registrationLogout.status).toBe(200)

    const connected = await connectMiuskServer(baseUrl, {
      fetch: fetchImpl,
      now: () => Date.now() + clockOffset,
    })
    expect(connected.status).toBe('connected')
    if (connected.status !== 'connected') return
    const client = connected.client

    expect(connected.probe.info.service).toBe('miusk')
    expect(calls[0].path).toBe('/api/info')
    expect(calls[0].credentials).toBe('omit')
    expect(calls[0].redirect).toBe('manual')

    const authStatus = await client.auth.getStatus()
    expect(authStatus.initialized).toBe(true)
    expect(authStatus.registrationEnabled).toBe(true)
    const statusCall = calls[calls.length - 1]!
    expect(statusCall.path).toBe('/api/v1/auth/status')
    expect(statusCall.authorization).toBeNull()

    const user = await client.login({ username, password, deviceId })
    expect(user.id).toBe(registered.user.id)
    expect(user.username).toBe(username)
    expect('accessToken' in user).toBe(false)
    expect(client.currentUser?.id).toBe(user.id)
    expect(client.isAuthenticated).toBe(true)

    const loginCall = calls.find((call) => call.path === '/api/v1/auth/login')
    expect(loginCall?.authorization).toBeNull()
    expect(loginCall?.body).toEqual({ username, password, deviceId })
    expect(loginCall?.credentials).toBe('omit')
    expect(loginCall?.redirect).toBe('manual')

    // The script starts Ktor with a 60 second access-token TTL. Advance the
    // client clock past expiresIn to exercise real refresh rotation.
    clockOffset = 61_000
    const profile = await client.me()
    expect(profile.id).toBe(user.id)

    const refreshCalls = calls.filter((call) => call.path === '/api/v1/auth/refresh')
    expect(refreshCalls).toHaveLength(1)
    expect(refreshCalls[0].authorization).toBeNull()
    expect(refreshCalls[0].credentials).toBe('omit')
    expect(refreshCalls[0].redirect).toBe('manual')
    expect(typeof (refreshCalls[0].body as { refreshToken: string }).refreshToken).toBe('string')

    // A real 401 from Ktor triggers one refresh and one successful retry.
    clockOffset = 0
    forceUnauthorizedOnce = true
    const retriedProfile = await client.me()
    expect(retriedProfile.id).toBe(user.id)
    const allRefreshCalls = calls.filter((call) => call.path === '/api/v1/auth/refresh')
    expect(allRefreshCalls).toHaveLength(2)
    const refreshToken = (allRefreshCalls[1].body as { refreshToken: string }).refreshToken
    expect(typeof refreshToken).toBe('string')

    const meCalls = calls.filter((call) => call.path === '/api/v1/auth/me')
    const lastMeAuthorization = meCalls[meCalls.length - 1]?.authorization
    expect(lastMeAuthorization).toMatch(/^Bearer /)
    const accessToken = lastMeAuthorization!.slice('Bearer '.length)

    // Prepare the temporary library track and cover via the real Ktor API.
    const authHeaders = { Accept: 'application/json', Authorization: `Bearer ${accessToken}` }
    const libraries = await client.library.listLibraries()
    const libraryId = libraries[0].id
    const scanJob = await client.library.triggerScan(libraryId, {
      scanType: 'INCREMENTAL',
      targetSubPath: null,
    })
    expect(scanJob.id).toBeTruthy()
    let scanFinished = false
    for (let i = 0; i < 200 && !scanFinished; i++) {
      const detail = await client.library.getScanJobDetail(scanJob.id)
      expect(detail.job.id).toBe(scanJob.id)
      expect(Array.isArray(detail.issues)).toBe(true)
      scanFinished = detail.job.finishedAt != null
      if (!scanFinished) await new Promise((resolve) => setTimeout(resolve, 25))
    }
    expect(scanFinished).toBe(true)

    const tracks = await client.catalog.queryTracks({ limit: 10, offset: 0 })
    const track = tracks.items[0]
    expect(track?.id).toBeTruthy()
    expect(track?.artworkId).toBeTruthy()

    const copy = { trackId: track.id, status: 'VERIFICATION_FAILED', clientUpdatedAt: 20 } as const
    const synced = await client.downloads.syncDownloads({ expectedUserId: user.id, items: [copy] })
    const failed = synced.items[0].copy
    expect(failed).toMatchObject({ ...copy, deviceId, available: false })
    expect(await client.downloads.removeDownload(track.id, { clientUpdatedAt: 19 })).toEqual(failed)
    await expect(client.downloads.syncDownloads({
      items: [{ ...copy, status: 'VERIFIED', verifiedSha256: 'ab'.repeat(32) }],
    })).rejects.toMatchObject({ status: 409, code: 'DOWNLOAD_VERSION_CONFLICT' })
    expect((await client.downloads.listDownloads({ deviceId })).items).toEqual([failed])
    expect((await client.downloads.listDownloadDevices())[0]).toMatchObject({ deviceId, failedCount: 1 })
    const removed = await client.downloads.removeDownload(track.id, { clientUpdatedAt: 21 })
    expect(removed.status).toBe('REMOVED')
    const delta = await client.downloads.listDownloadChanges({ after: failed.sequence })
    expect(delta.items).toEqual([removed])
    expect(delta.nextAfter).toBe(failed.sequence + 1)

    // Typed business methods use the same in-memory Bearer session against real Ktor routes.
    const listedLibraries = await client.library.listLibraries()
    expect(listedLibraries.some((library) => library.id === libraryId)).toBe(true)
    const stats = await client.library.getLibraryStats()
    expect(stats.libraryCount).toBeGreaterThanOrEqual(1)
    expect(stats.trackCount).toBeGreaterThanOrEqual(1)
    expect(stats.albumCount).toBeGreaterThanOrEqual(1)

    const recentTracks = await client.library.listRecentTracks()
    expect(recentTracks.items.some((item) => item.id === track.id)).toBe(true)
    const limitedRecent = await client.library.listRecentTracks({ limit: 1 })
    expect(limitedRecent.limit).toBe(1)
    expect(limitedRecent.items.length).toBeLessThanOrEqual(1)

    const trackPage = await client.catalog.queryTracks({
      libraryId,
      includeMissing: false,
      sort: 'title',
      order: 'asc',
      limit: 10,
      offset: 0,
    })
    expect(trackPage.items.some((item) => item.id === track.id)).toBe(true)
    expect(trackPage.limit).toBe(10)
    expect(trackPage.offset).toBe(0)

    const trackDetail = await client.catalog.getTrackDetail(track.id)
    expect(trackDetail.track.id).toBe(track.id)
    expect(Array.isArray(trackDetail.credits)).toBe(true)
    const lyrics = await client.catalog.getTrackLyrics(track.id)
    expect(Array.isArray(lyrics.lyrics)).toBe(true)

    const albums = await client.catalog.queryAlbums({ limit: 10, offset: 0 })
    expect(albums.items.length).toBeGreaterThanOrEqual(1)
    const album = albums.items[0]
    const albumDetail = await client.catalog.getAlbumDetail(album.id)
    expect(albumDetail.album.id).toBe(album.id)
    expect(albumDetail.tracks.some((item) => item.id === track.id)).toBe(true)

    const artists = await client.catalog.queryArtists({
      sort: 'name',
      order: 'asc',
      limit: 10,
      offset: 0,
    })
    expect(artists.items.length).toBeGreaterThanOrEqual(1)
    const artist = artists.items[0]
    const artistDetail = await client.catalog.getArtistDetail(artist.id)
    expect(artistDetail.artist.id).toBe(artist.id)

    const genres = await client.catalog.listGenres()
    expect(genres.some((genre) => genre.name === 'Pop')).toBe(true)

    const search = await client.catalog.searchCatalog({ q: 'Smoke', type: 'TRACK', limit: 10 })
    expect(search.query).toBe('Smoke')
    expect(search.tracks.some((item) => item.id === track.id)).toBe(true)

    let missingAlbumError: unknown
    try {
      await client.catalog.getAlbumDetail('missing-album')
    } catch (error) {
      missingAlbumError = error
    }
    expect(missingAlbumError).toBeInstanceOf(MiuskApiError)
    expect(missingAlbumError).toMatchObject({ status: 404, code: 'ALBUM_NOT_FOUND' })

    // Library management: scan details, split rules, index rebuild and isolated CRUD.
    const splitConfig = await client.library.getArtistSplitConfig()
    expect(Array.isArray(splitConfig.separators)).toBe(true)
    const updatedSplit = await client.library.updateArtistSplitConfig({
      ...splitConfig,
      enabled: !splitConfig.enabled,
    })
    expect(updatedSplit.enabled).toBe(!splitConfig.enabled)
    const restoredSplit = await client.library.updateArtistSplitConfig(splitConfig)
    expect(restoredSplit).toEqual(splitConfig)

    const rebuilt = await client.library.rebuildSearchIndex()
    expect(rebuilt.message).toBeTruthy()

    const scanJobs = await client.library.listScanJobs({ libraryId, limit: 5 })
    expect(scanJobs.jobs.some((job) => job.id === scanJob.id)).toBe(true)
    expect(Array.isArray(scanJobs.activeScans)).toBe(true)
    await expect(client.library.cancelScan(libraryId)).rejects.toMatchObject({
      status: 409,
      code: 'SCAN_NOT_RUNNING',
    })
    await expect(
      client.library.triggerScan(libraryId, {
        scanType: 'TARGET_PATH',
        targetSubPath: '../outside',
      }),
    ).rejects.toMatchObject({ status: 400, code: 'VALIDATION_ERROR' })

    // Only create/update libraries inside the isolated temporary music directory.
    const musicDir = process.env.MIUSK_SMOKE_MUSIC_DIR
    if (!musicDir) throw new Error('MIUSK_SMOKE_MUSIC_DIR is required for isolated smoke')
    const secondaryRoot = join(musicDir, 'smoke-secondary')
    const secondaryUpdatedRoot = join(musicDir, 'smoke-secondary-updated')
    const createdLibrary = await client.library.createLibrary({
      name: 'Smoke Secondary',
      sourceType: 'LOCAL_FS',
      rootUri: secondaryRoot,
      isReadonly: true,
      isEnabled: false,
    })
    expect(createdLibrary.id).toBeTruthy()
    expect(createdLibrary.sourceType).toBe('LOCAL_FS')
    expect(createdLibrary.isReadonly).toBe(true)
    expect(createdLibrary.isEnabled).toBe(false)
    const updatedLibrary = await client.library.updateLibrary(createdLibrary.id, {
      name: 'Smoke Secondary Updated',
      rootUri: secondaryUpdatedRoot,
      isReadonly: false,
      isEnabled: true,
    })
    expect(updatedLibrary.name).toBe('Smoke Secondary Updated')
    expect(updatedLibrary.isReadonly).toBe(false)
    expect(updatedLibrary.isEnabled).toBe(true)
    const afterCreate = await client.library.listLibraries()
    expect(afterCreate.some((item) => item.id === createdLibrary.id)).toBe(true)
    const deleted = await client.library.deleteLibrary(createdLibrary.id)
    expect(deleted.message).toBeTruthy()
    const afterDelete = await client.library.listLibraries()
    expect(afterDelete.some((item) => item.id === createdLibrary.id)).toBe(false)
    await expect(client.library.getScanJobDetail('missing-job')).rejects.toMatchObject({
      status: 404,
      code: 'SCAN_JOB_NOT_FOUND',
    })

    // Favorites: star is idempotent, unstar removes the entity.
    await client.collection.starEntity({ entityType: 'TRACK', entityId: track.id })
    await client.collection.starEntity({ entityType: 'TRACK', entityId: track.id })
    await client.collection.starEntity({ entityType: 'ALBUM', entityId: album.id })
    await client.collection.starEntity({ entityType: 'ARTIST', entityId: artist.id })
    const favorites = await client.collection.getFavorites()
    expect(favorites.tracks.filter((item) => item.id === track.id)).toHaveLength(1)
    expect(favorites.albums.some((item) => item.id === album.id)).toBe(true)
    expect(favorites.artists.some((item) => item.id === artist.id)).toBe(true)
    await client.collection.unstarEntity({ entityType: 'TRACK', entityId: track.id })
    const afterUnstar = await client.collection.getFavorites()
    expect(afterUnstar.tracks.some((item) => item.id === track.id)).toBe(false)

    // Play batch: event IDs are idempotent and stats honor limit/offset/library filters.
    const playEvent = {
      eventId: crypto.randomUUID(),
      trackId: track.id,
      playedAtMs: Date.now() - 1000,
      timeZone: 'America/New_York',
    }
    const playRequest = {
      source: 'NATIVE' as const,
      expectedUserId: user.id,
      events: [playEvent],
    }
    const firstPlay = await client.collection.submitPlayBatch(playRequest)
    expect(firstPlay.items).toHaveLength(1)
    expect(firstPlay.items[0]).toMatchObject({
      eventId: playEvent.eventId,
      trackId: track.id,
      playedAtMs: playEvent.playedAtMs,
      timeZone: 'America/New_York',
      source: 'NATIVE',
    })
    const replayPlay = await client.collection.submitPlayBatch(playRequest)
    expect(replayPlay.items[0].sequence).toBe(firstPlay.items[0].sequence)
    const recentPlayedTracks = await client.collection.listRecentPlayedTracks({
      libraryId,
      limit: 5,
      offset: 0,
    })
    expect(recentPlayedTracks.limit).toBe(5)
    expect(recentPlayedTracks.offset).toBe(0)
    const recentTrack = recentPlayedTracks.items.find((item) => item.track.id === track.id)
    expect(recentTrack?.playCount).toBe(1)
    const recentPlayedAlbums = await client.collection.listRecentPlayedAlbums({
      libraryId,
      limit: 5,
    })
    expect(recentPlayedAlbums.items.some((item) => item.album.id === album.id)).toBe(true)
    const frequentTracks = await client.collection.listFrequentPlayedTracks({ limit: 5 })
    expect(frequentTracks.items.find((item) => item.track.id === track.id)?.playCount).toBe(1)
    const frequentAlbums = await client.collection.listFrequentPlayedAlbums({ limit: 5 })
    expect(frequentAlbums.items.some((item) => item.album.id === album.id)).toBe(true)

    // Playlist CRUD across the typed collection namespace.
    const createdPlaylist = await client.collection.createPlaylist({
      name: 'Smoke Mix',
      comment: null,
      isPublic: false,
      trackIds: [track.id],
    })
    const playlistId = createdPlaylist.playlist.id
    expect(createdPlaylist.playlist.name).toBe('Smoke Mix')
    expect(createdPlaylist.playlist.comment).toBeNull()
    expect(createdPlaylist.playlist.isPublic).toBe(false)
    expect(createdPlaylist.tracks.map((item) => item.id)).toEqual([track.id])
    const listedPlaylists = await client.collection.listPlaylists()
    expect(listedPlaylists.some((playlist) => playlist.id === playlistId)).toBe(true)
    const updatedPlaylist = await client.collection.updatePlaylist(playlistId, {
      name: 'Smoke Mix Updated',
      comment: 'Updated comment',
      isPublic: true,
      addTrackIds: [],
      removePositions: [],
    })
    expect(updatedPlaylist.playlist.name).toBe('Smoke Mix Updated')
    expect(updatedPlaylist.playlist.comment).toBe('Updated comment')
    expect(updatedPlaylist.playlist.isPublic).toBe(true)
    const playlistDetail = await client.collection.getPlaylistDetail(playlistId)
    expect(playlistDetail.playlist.id).toBe(playlistId)
    expect(playlistDetail.tracks.some((item) => item.id === track.id)).toBe(true)
    await client.collection.deletePlaylist(playlistId)
    await expect(client.collection.getPlaylistDetail(playlistId)).rejects.toMatchObject({
      status: 404,
      code: 'PLAYLIST_NOT_FOUND',
    })

    // Scrape: empty local provider settings and safe errors only; no external plugins or hosts.
    const publicProviders = await client.scrape.listProviders(false)
    expect(publicProviders.sources).toEqual([])
    expect(publicProviders.settings).toEqual({ enabledIds: [], defaultId: null })
    const managedProviders = await client.scrape.listProviders(true)
    expect(managedProviders.sources).toEqual([])
    const configuredProviders = await client.scrape.configureProviders({
      enabledIds: [],
      defaultId: null,
    })
    expect(configuredProviders.settings).toEqual({ enabledIds: [], defaultId: null })
    await expect(
      client.scrape.readPluginCatalog({ url: 'local://miusk-plugins' }),
    ).rejects.toMatchObject({ status: 400, code: 'CATALOG_INVALID' })
    await expect(
      client.scrape.installPlugins({ catalogId: crypto.randomUUID(), ids: ['missing'] }),
    ).rejects.toMatchObject({ status: 409, code: 'SCRAPE_EXPIRED' })

    const scrapeRevision = (await client.metadata.loadMedia(track.id)).revision
    await expect(
      client.scrape.searchSource(track.id, {
        revision: scrapeRevision,
        providerId: 'missing-provider',
        keyword: 'Smoke',
        page: 1,
      }),
    ).rejects.toMatchObject({ status: 409, code: 'SCRAPE_EXPIRED' })
    await expect(
      client.scrape.resolveMatch(track.id, {
        revision: scrapeRevision,
        candidateId: crypto.randomUUID(),
      }),
    ).rejects.toMatchObject({ status: 409, code: 'SCRAPE_EXPIRED' })
    await expect(
      client.scrape.previewMatch(track.id, {
        revision: scrapeRevision,
        choices: { title: crypto.randomUUID() },
      }),
    ).rejects.toMatchObject({ status: 409, code: 'SCRAPE_EXPIRED' })
    await expect(
      client.scrape.applyMatch(track.id, {
        revision: scrapeRevision,
        previewId: crypto.randomUUID(),
      }),
    ).rejects.toMatchObject({ status: 409, code: 'SCRAPE_EXPIRED' })
    await expect(
      client.scrape.batchPreview(track.id, {
        providerId: 'missing-provider',
        fields: { title: 'FILL' },
        filename: false,
        revision: scrapeRevision,
      }),
    ).rejects.toMatchObject({ status: 409, code: 'SCRAPE_EXPIRED' })
    const missingCover = await client.media.requestMatchCover(
      track.id,
      crypto.randomUUID(),
      scrapeRevision,
    )
    expect(missingCover.status).toBe(409)
    await missingCover.body?.cancel()

    // Direct authenticated audio GET/HEAD with Range and raw status preservation.
    const partialAudio = await client.media.requestTrackAudio(track.id, { range: 'bytes=0-15' })
    expect(partialAudio.status).toBe(206)
    expect(partialAudio.headers.get('content-range')).toMatch(/^bytes 0-15\/\d+$/)
    expect(partialAudio.headers.get('x-miusk-delivery')).toBe('original')
    const partialBytes = new Uint8Array(await partialAudio.arrayBuffer())
    expect(new TextDecoder().decode(partialBytes.slice(0, 4))).toBe('RIFF')
    const headAudio = await client.media.requestTrackAudio(track.id, { method: 'HEAD' })
    expect(headAudio.status).toBe(200)
    expect(headAudio.headers.get('accept-ranges')).toBe('bytes')
    const badRange = await client.media.requestTrackAudio(track.id, { range: 'bytes=999999-' })
    expect(badRange.status).toBe(416)

    // Direct artwork GET/HEAD with size and ETag revalidation (304 preserved).
    const artwork = await client.media.requestArtwork(track.artworkId, { size: 128 })
    expect(artwork.status).toBe(200)
    expect(artwork.headers.get('content-type')).toBe('image/png')
    const artworkEtag = artwork.headers.get('etag')
    expect(typeof artworkEtag).toBe('string')
    await artwork.arrayBuffer()
    const notModified = await client.media.requestArtwork(track.artworkId, {
      method: 'HEAD',
      size: 128,
      ifNoneMatch: artworkEtag!,
    })
    expect(notModified.status).toBe(304)
    expect(notModified.headers.get('etag')).toBe(artworkEtag)

    // Scan SSE is authenticated and returns raw event-stream bytes.
    const sseController = new AbortController()
    const sse = await client.media.openScanEvents({
      libraryId,
      signal: sseController.signal,
    })
    expect(sse.status).toBe(200)
    expect(sse.headers.get('content-type')).toContain('text/event-stream')
    const sseReader = sse.body!.getReader()
    let sseText = ''
    for (let i = 0; i < 20 && !sseText.includes('event: snapshot'); i++) {
      const chunk = await sseReader.read()
      if (chunk.done) break
      sseText += new TextDecoder().decode(chunk.value)
    }
    expect(sseText).toContain('event: snapshot')
    await sseReader.cancel()
    sseController.abort()
    const unauthenticatedSse = await fetch(`${baseUrl}/api/v1/libraries/scans/events`)
    expect(unauthenticatedSse.status).toBe(401)

    // Short-lived playback ticket: only the opaque ticket is in the URL and raw original audio only.
    const ticketResponse = await fetch(`${baseUrl}/api/v1/tracks/${track.id}/playback-ticket`, {
      method: 'POST',
      headers: authHeaders,
    })
    expect(ticketResponse.status).toBe(201)
    expect(ticketResponse.headers.get('cache-control')).toBe('private, no-store')
    await ticketResponse.body?.cancel()
    const playback = await client.media.createPlaybackTicket(track.id)
    expect(playback.trackId).toBe(track.id)
    expect(playback.url.startsWith(`${baseUrl}/api/v1/playback/`)).toBe(true)
    expect(playback.url).not.toContain(accessToken)
    expect(playback.expiresAt).toBeGreaterThan(Date.now())
    const ticketToken = playback.url.slice(playback.url.lastIndexOf('/') + 1)
    const ticketRange = await fetch(`${playback.url}?format=mp3&maxBitRate=8&timeOffset=1&verify=sha256`, {
      headers: { Range: 'bytes=0-15' },
    })
    expect(ticketRange.status).toBe(206)
    expect(ticketRange.headers.get('cache-control')).toBe('private, no-store')
    expect(ticketRange.headers.get('x-miusk-delivery')).toBe('original')
    expect(ticketRange.headers.get('x-miusk-source-sha256')).toBeNull()
    const ticketBytes = new Uint8Array(await ticketRange.arrayBuffer())
    expect(new TextDecoder().decode(ticketBytes.slice(0, 4))).toBe('RIFF')
    const ticketHead = await fetch(playback.url, { method: 'HEAD' })
    expect(ticketHead.status).toBe(200)
    expect(ticketHead.headers.get('cache-control')).toBe('private, no-store')
    expect(ticketHead.headers.get('accept-ranges')).toBe('bytes')
    const ticketAsBearer = await fetch(`${baseUrl}/api/v1/auth/me`, {
      headers: { Accept: 'application/json', Authorization: `Bearer ${ticketToken}` },
    })
    expect(ticketAsBearer.status).toBe(401)

    // Metadata editing against the isolated temporary library only.
    const selection = await client.metadata.createTrackSelection({
      libraryId,
      includeMissing: false,
      excludeIds: [],
    })
    expect(selection.total).toBeGreaterThanOrEqual(1)
    const selectionPage = await client.metadata.loadTrackSelectionPage({
      selectionId: selection.selectionId,
      offset: 0,
      limit: 1,
    })
    expect(selectionPage.offset).toBe(0)
    expect(selectionPage.items[0]?.track.id).toBe(track.id)
    expect(typeof selectionPage.items[0]?.revision).toBe('number')

    const tagBatch = await client.metadata.loadTagBatch({ ids: [track.id] })
    const loadedTag = tagBatch[track.id]!
    expect(loadedTag.values.title).toBe('Smoke Song')
    const savedTagBatch = await client.metadata.saveTagBatch({
      patches: {
        [track.id]: {
          revision: loadedTag.revision,
          changes: { comment: 'Smoke comment' },
          clear: [],
          lock: [],
          unlock: [],
          restore: [],
        },
      },
    })
    expect(savedTagBatch[track.id]?.values.comment).toBe('Smoke comment')
    expect(savedTagBatch[track.id]?.revision).toBe(loadedTag.revision + 1)
    await expect(
      client.metadata.saveTagBatch({
        patches: {
          [track.id]: {
            revision: loadedTag.revision,
            changes: { comment: 'Stale' },
            clear: [],
            lock: [],
            unlock: [],
            restore: [],
          },
        },
      }),
    ).rejects.toMatchObject({ status: 409, code: 'METADATA_VERSION_CONFLICT' })

    const entityProfile = await client.metadata.loadProfile('albums', album.id)
    expect(entityProfile.preview).toHaveLength(64)
    expect(entityProfile.values.title).toBe('Smoke Album')
    const savedProfile = await client.metadata.saveProfile('albums', album.id, {
      revision: entityProfile.revision,
      preview: entityProfile.preview,
      changes: { sortTitle: 'Smoke Album Sort' },
      restore: [],
    })
    expect(savedProfile.revision).toBe(entityProfile.revision + 1)
    expect(savedProfile.values.sortTitle).toBe('Smoke Album Sort')

    const media = await client.metadata.loadMedia(track.id)
    expect(media.artworkId).toBe(track.artworkId)
    expect(media.revision).toBeGreaterThan(0)
    const covered = await client.metadata.saveCover(track.id, {
      revision: media.revision,
      albumRevisions: media.albumRevisions,
      useCurrent: true,
    })
    expect(covered.revision).toBe(media.revision + 1)
    const savedLyrics = await client.metadata.saveLyrics(track.id, {
      revision: covered.revision,
      content: '[00:01.00]Smoke lyrics',
    })
    expect(savedLyrics.lyrics).toContain('Smoke lyrics')
    expect(savedLyrics.revision).toBe(covered.revision + 1)

    const avatarCovers = await client.metadata.listArtistAvatarCovers(artist.id)
    expect(avatarCovers.length).toBeGreaterThanOrEqual(1)
    const avatarArtworkId = avatarCovers[0].artworkId
    const savedAvatar = await client.metadata.saveArtistAvatar(artist.id, {
      artworkId: avatarArtworkId,
    })
    expect(savedAvatar.artworkId).toBe(avatarArtworkId)
    const resetAvatar = await client.metadata.saveArtistAvatar(artist.id, { reset: true })
    expect(resetAvatar.id).toBe(artist.id)

    const finalMedia = await client.metadata.loadMedia(track.id)
    const writeback = await client.metadata.writeTags(track.id, {
      revision: finalMedia.revision,
      fields: ['comment'],
    })
    expect(writeback.backup).toBeTruthy()

    // Account: profile update, password token rotation and current-device revocation.
    const updatedProfile = await client.updateProfile({ displayName: 'Smoke User Updated' })
    expect(updatedProfile.displayName).toBe('Smoke User Updated')
    expect('accessToken' in updatedProfile).toBe(false)
    expect(client.currentUser?.displayName).toBe('Smoke User Updated')

    const newPassword = `Smoke-${crypto.randomUUID()}`
    const changedPassword = await client.changePassword({
      currentPassword: password,
      newPassword,
    })
    expect(changedPassword.id).toBe(user.id)
    expect('accessToken' in changedPassword).toBe(false)
    const oldTokenMe = await fetch(`${baseUrl}/api/v1/auth/me`, { headers: authHeaders })
    expect(oldTokenMe.status).toBe(401)
    await oldTokenMe.body?.cancel()
    const oldRefresh = await fetch(`${baseUrl}/api/v1/auth/refresh`, {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify({ refreshToken }),
    })
    expect(oldRefresh.status).toBe(401)
    await oldRefresh.body?.cancel()
    await expect(client.me()).resolves.toMatchObject({
      id: user.id,
      displayName: 'Smoke User Updated',
    })
    const sessionsAfterChange = await client.auth.listSessions()
    expect(sessionsAfterChange.filter((item) => item.isCurrent)).toHaveLength(1)

    const auditLogs = await client.auth.listAuditLogs()
    expect(auditLogs.some((log) => log.eventType === 'TOKEN_REFRESHED')).toBe(false)
    expect(auditLogs.some((log) => log.eventType === 'PASSWORD_CHANGED')).toBe(true)
    const adminUsers = await client.auth.listAdminUsers()
    expect(adminUsers.some((item) => item.id === user.id)).toBe(true)

    const tempUsername = `smoke_${crypto.randomUUID().slice(0, 8)}`
    const createdUser = await client.auth.adminCreateUser({
      username: tempUsername,
      password: `Smoke-${crypto.randomUUID()}`,
      displayName: null,
      email: null,
      role: 'USER',
      isActive: true,
    })
    expect(createdUser.username).toBe(tempUsername)
    const updatedUser = await client.auth.adminUpdateUser(createdUser.id, {
      displayName: 'Smoke Member',
      role: 'USER',
      isActive: false,
    })
    expect(updatedUser.displayName).toBe('Smoke Member')
    const resetPassword = await client.auth.adminResetPassword(createdUser.id, {
      newPassword: `Smoke-${crypto.randomUUID()}`,
    })
    expect(resetPassword.message).toBeTruthy()
    const deletedUser = await client.auth.adminDeleteUser(createdUser.id)
    expect(deletedUser.message).toBeTruthy()

    const second = await connectMiuskServer(baseUrl, {
      fetch: fetchImpl,
      now: () => Date.now() + clockOffset,
    })
    expect(second.status).toBe('connected')
    if (second.status !== 'connected') return
    const secondUser = await second.client.login({
      username,
      password: newPassword,
      deviceId: crypto.randomUUID(),
    })
    expect(secondUser.id).toBe(user.id)
    const secondSessions = await second.client.auth.listSessions()
    const secondCurrent = secondSessions.find((item) => item.isCurrent)
    expect(secondCurrent).toBeTruthy()
    const revokedCurrent = await second.client.auth.revokeSession(secondCurrent!.id)
    expect(revokedCurrent.message).toBeTruthy()
    expect(second.client.isAuthenticated).toBe(false)
    await expect(second.client.me()).rejects.toMatchObject({ code: 'NOT_AUTHENTICATED' })
    second.client.dispose()

    const logout = await client.logout()
    expect(logout).toEqual({ remoteLogout: 'revoked' })
    expect(client.isAuthenticated).toBe(false)
    expect(client.currentUser).toBeNull()

    const revokedTicket = await fetch(playback.url, { headers: { Range: 'bytes=0-3' } })
    expect(revokedTicket.status).toBe(401)
    expect(((await revokedTicket.json()) as { code: string }).code).toBe('PLAYBACK_TICKET_INVALID')
    const revokedStream = await fetch(`${baseUrl}/api/v1/tracks/${track.id}/stream`, {
      headers: { Authorization: `Bearer ${accessToken}` },
    })
    expect(revokedStream.status).toBe(401)

    const revokedMe = await fetch(`${baseUrl}/api/v1/auth/me`, {
      headers: { Accept: 'application/json', Authorization: `Bearer ${accessToken}` },
    })
    expect(revokedMe.status).toBe(401)
    const revokedMeBody = (await revokedMe.json()) as { code: string; requestId?: string }
    expect(revokedMeBody.code).toBe('UNAUTHORIZED')
    expect(typeof revokedMeBody.requestId).toBe('string')

    const revokedRefresh = await fetch(`${baseUrl}/api/v1/auth/refresh`, {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify({ refreshToken }),
    })
    expect(revokedRefresh.status).toBe(401)
    expect(((await revokedRefresh.json()) as { code: string }).code).toBe('INVALID_REFRESH_TOKEN')

    let loginError: unknown
    try {
      await client.login({ username, password: `${password}-wrong`, deviceId })
    } catch (error) {
      loginError = error
    }
    expect(loginError).toBeInstanceOf(MiuskApiError)
    const apiError = loginError as MiuskApiError
    expect(apiError.status).toBe(401)
    expect(apiError.code).toBe('INVALID_CREDENTIALS')
    expect(typeof apiError.requestId).toBe('string')
    expect(client.isAuthenticated).toBe(false)
    await expect(client.me()).rejects.toMatchObject({ status: 0, code: 'NOT_AUTHENTICATED' })
  },
  30_000,
)
