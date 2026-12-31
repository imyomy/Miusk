# @miusk/api-client

框架无关的 TypeScript API Client，供独立 Web 与 Electron 等客户端复用。当前包含服务器探测（`probeServer`）、单服务器会话与账号管理（`connectMiuskServer` / `MiuskClient`，含资料、改密、会话、Subsonic 凭据、API Key 与管理员接口）、曲库浏览/详情/歌词/流派/搜索与曲库统计读取、收藏/播放记录与统计/歌单 CRUD、曲目选择与元数据/媒体/资料/头像/歌词/标签写回、在线来源与匹配刮削、鉴权直连音频/封面/匹配封面/扫描 SSE，以及可选的短时播放票据。不依赖 Web 框架，不读写浏览器存储，不实现持久化、UI 或 BFF。

## 接入示例

```ts
import { connectMiuskServer, MiuskApiError } from '@miusk/api-client'

const connected = await connectMiuskServer('https://music.example.com/miusk/')
if (connected.status !== 'connected') {
  // incompatible / unsupported / network-error：明确提示，不伪装成功
  throw new Error(`Server not usable: ${connected.status}`)
}

const client = connected.client // 已绑定规范化基址（含子路径）和兼容的主版本
try {
  const user = await client.login({
    username,
    password,
    deviceId, // 每个安装实例生成的稳定 UUID
  })
  const profile = await client.me() // 按 expiresIn 或 401 自动续期
  await client.logout()
} catch (error) {
  if (error instanceof MiuskApiError) {
    // status 保留 HTTP 状态码（无响应时为 0），code 保留服务端错误码，requestId 用于排查
  }
}
```

登录、账号切换与 `dispose()` 只作废本地会话：再次 `login()` 和 `dispose()` 不会调用服务端注销旧会话；需要远程撤销时先调用 `logout()`。`dispose()` 会清理内存令牌、递增会话代次，使旧实例的后续调用和在途结果全部失败；切换服务器时应创建新实例并调用旧实例的 `dispose()`。

## 业务读取接口

已迁移的读取接口按业务域定义在 [`src/catalog.ts`](src/catalog.ts) 与 [`src/library.ts`](src/library.ts)，分别通过 `client.catalog.*` 与 `client.library.*` 暴露；直连音频、封面、头像、匹配封面、扫描 SSE 与播放票据通过 `client.media.*` 暴露。所有方法复用 `@miusk/shared` 的响应类型，保留分页、筛选、`false`/`0`、子路径与 ID 编码：

```ts
const page = await client.catalog.queryTracks({ libraryId, sort: 'title', limit: 50, offset: 0 })
const album = await client.catalog.getAlbumDetail(albumId)
const lyrics = await client.catalog.getTrackLyrics(trackId)
const genres = await client.catalog.listGenres()
const results = await client.catalog.searchCatalog({ q: 'jazz', type: 'ALBUM', limit: 30 })
const stats = await client.library.getLibraryStats()
const libraries = await client.library.listLibraries()
const recent = await client.library.listRecentTracks({ limit: 8 })
```

当前目录读取接口包括：`queryAlbums`、`getAlbumDetail`、`queryArtists`、`getArtistDetail`、`queryTracks`、`getTrackDetail`、`getTrackLyrics`、`listGenres`、`searchCatalog`。`client.library.*` 提供曲库读取、管理与扫描（`createLibrary`、`updateLibrary`、`deleteLibrary`、`triggerScan`、`cancelScan`、`listScanJobs`、`getScanJobDetail`，详情固定带 `includeIssues=true&issuesLimit=200`）、艺术家拆分规则（`getArtistSplitConfig`、`updateArtistSplitConfig`）与索引重建（`rebuildSearchIndex`）。`listGenres`、`listLibraries` 直接返回数组，其余保留服务端响应结构。

这些方法通过 `MiuskTransport` 执行固定业务端点请求。`MiuskClient` 内部将其绑定到内存 Bearer 会话、401 单飞续期、会话切换保护和 `AbortSignal`，不向调用方暴露任意路径发凭据的入口。Web 管理后台与其他客户端一样直接使用 `MiuskClient`，不再有 Server Functions、Web BFF 或 HttpOnly Cookie 适配层；Web 的薄适配函数与 Zod 校验位于 `apps/web/src/api/`，仅负责把结果映射为原有 `ApiResult` 形态。直接使用 `MiuskClient` 即可访问这些方法；独立工厂（`createLibraryApi`、`createMetadataApi` 等）主要供客户端内部的组合与测试复用。

## 账号与认证

[`src/auth.ts`](src/auth.ts) 的 `createAuthApi(transport, publicTransport)` 固定端点工厂供 `MiuskClient` 与其他宿主共用。公开端点（`status`、`login`、`register`）严格走无凭据 transport；Web 使用同一个客户端在内存持有 Bearer 会话，按服务器持久化 `deviceId`、执行 Zod 校验并映射为 `ApiResult`，不再使用 HttpOnly Cookie 或服务端会话，审计日志保留固定过滤参数（`limit=100&includeTokenRefresh=false`）。

独立客户端通过 `client.login / register / me / updateProfile / changePassword / logout` 管理当前会话，其余状态、会话、Subsonic 凭据、API Key、管理员用户与审计操作位于 `client.auth.*`：

```ts
await client.auth.getStatus()
const sessions = await client.auth.listSessions()
const updated = await client.updateProfile({ displayName: 'Alice' })
await client.changePassword({ currentPassword, newPassword }) // 换新令牌并隔离旧请求
await client.auth.listAuditLogs()
await client.auth.revokeSession(currentSessionId) // 撤销当前设备时同步清理本地会话
```

默认只在客户端私有内存保存令牌，`AuthResponse` 不返回给独立端 UI。宿主可在连接选项中提供 `onRefreshSessionChange`，保存轮换后的刷新令牌与账号、会话标识，并在连接到同一服务器后用 `restoreSession` 恢复。该回调不会收到访问令牌。`changePassword` 成功后会替换私有令牌并中止旧会话请求；错误密码等业务 401（`INVALID_CREDENTIALS`）不续期、不重试、不清除当前会话。

## 收藏、播放记录与歌单

收藏（`getFavorites`、`starEntity`、`unstarEntity`）、播放上报与统计（`submitPlayBatch`、`listRecentPlayedTracks`、`listRecentPlayedAlbums`、`listFrequentPlayedTracks`、`listFrequentPlayedAlbums`）与歌单 CRUD（`listPlaylists`、`createPlaylist`、`getPlaylistDetail`、`updatePlaylist`、`deletePlaylist`）定义在 [`src/collection.ts`](src/collection.ts)，同时通过 `client.collection.*` 暴露：

```ts
await client.collection.starEntity({ entityType: 'TRACK', entityId })
await client.collection.submitPlayBatch({
  source: 'NATIVE',
  expectedUserId: user.id, // 事件归属账号校验；可省略或为 null
  events: [{ eventId, trackId, playedAtMs, timeZone }], // 同账号同 eventId 幂等
})
const recent = await client.collection.listRecentPlayedTracks({
  libraryId,
  limit: 6,
  offset: 0,
})
const playlists = await client.collection.listPlaylists() // 直接返回数组
const created = await client.collection.createPlaylist({
  name: 'Mix',
  comment: null, // 保留 null / 可选值的服务端语义
  isPublic: false,
  trackIds: [trackId],
})
```

这些方法复用共享契约的请求/响应类型，路径与 ID 编码固定；`client.collection.*` 自动使用当前会话 Bearer、单飞续期、会话切换保护与 `AbortSignal`，不暴露任意路径的凭据入口。写操作仅在明确 401 时续期并至多重试一次，其他失败不自动重试。

## 元数据、媒体与标签写回

[`src/metadata.ts`](src/metadata.ts) 通过同一个 `createMetadataApi(transport)` 工厂为 Web 与独立客户端提供 `client.metadata.*`：

```ts
const selection = await client.metadata.createTrackSelection({ libraryId, excludeIds: [] })
const page = await client.metadata.loadTrackSelectionPage({ selectionId: selection.selectionId, limit: 50 })
const tags = await client.metadata.loadTagBatch({ ids: [trackId] })
const profile = await client.metadata.loadProfile('albums', albumId)
const media = await client.metadata.loadMedia(trackId)
const covered = await client.metadata.saveCover(trackId, {
  revision: media.revision,
  albumRevisions: media.albumRevisions,
  remove: false,
  useCurrent: true,
})
const withLyrics = await client.metadata.saveLyrics(trackId, {
  revision: covered.revision,
  content: '...',
})
await client.metadata.saveArtistAvatar(artistId, { reset: true })
const written = await client.metadata.writeTags(
  trackId,
  { revision: withLyrics.revision, fields: ['comment'] }, // 默认 300s 超时，可传 timeoutMs 覆盖
)
```

所有请求保留共享契约字段与 revision 校验；`writeTags` 默认 `timeoutMs: 300_000`。`RequestOptions` / `ApiRequest` 的 `timeoutMs` 会透传给 transport，并与 `AbortSignal` 兼容：超时以 `TIMEOUT` 失败，Web 适配层将其映射为 `BACKEND_UNAVAILABLE`（HTTP 503）；写操作超时不会自动重试。直连音频、封面、扫描 SSE 与播放票据只接收 `signal`。

## 在线来源与匹配刮削

[`src/scrape.ts`](src/scrape.ts) 通过 `createScrapeApi(transport)` 工厂为 Web 与独立客户端提供 `client.scrape.*`：

```ts
const sources = await client.scrape.listProviders(false) // true 走管理端点，权限由服务端校验
const catalog = await client.scrape.readPluginCatalog({ url: catalogUrl }) // 默认 12s
await client.scrape.configureProviders({ enabledIds: [providerId], defaultId: providerId })
const matches = await client.scrape.searchSource(trackId, { revision, providerId, keyword, page: 1 })
const resolved = await client.scrape.resolveMatch(trackId, { revision, candidateId })
const preview = await client.scrape.previewMatch(trackId, { revision, choices })
await client.scrape.applyMatch(trackId, { revision, previewId: preview.previewId })
const batch = await client.scrape.batchPreview(trackId, {
  providerId,
  fields: { title: 'FILL' },
  filename: false,
  revision,
}) // 默认 32s
```

`listProviders`、`installPlugins`、`configureProviders` 保留管理/普通来源端点与权限边界；`searchSource` / `resolveMatch` / `previewMatch` / `applyMatch` 默认 22s，`readPluginCatalog` 默认 12s，`batchPreview` 默认 32s，均可通过 `timeoutMs` 覆盖。

## 直连音频、封面与扫描 SSE

`MiuskClient` 只向已绑定的规范化基址拼接固定端点，不接受任意 URL，也不把 Bearer 令牌放进取值或查询串。所有直连请求都使用 `credentials: 'omit'`、`redirect: 'manual'`、`cache: 'no-store'`，禁止 Cookie 与重定向；遇到 3xx 直接返回 `REDIRECT_BLOCKED`。

```ts
// 音频：原始响应，保留 200/206/304/416；GET 或 HEAD，支持 Range 与 Transcode Query
const audio = await client.media.requestTrackAudio(trackId, {
  range: 'bytes=0-1023',
  query: { format: 'raw' }, // 可选 AudioStreamQuery；由服务端协商
})
if (audio.status === 206) {
  // audio.headers.get('content-range') / audio.headers.get('x-miusk-delivery')
}

// 封面：支持 128 / 384 缩略图、HEAD 与 ETag 条件请求（304 原样返回）
const art = await client.media.requestArtwork(artworkId, { size: 384 })
const etag = art.headers.get('etag')
const check = await client.media.requestArtwork(artworkId, {
  method: 'HEAD',
  size: 384,
  ifNoneMatch: etag ?? undefined,
})
if (check.status === 304) {
  // 使用已有缓存
}

// 用户头像：受保护固定端点，返回原始图片流（200/204/404 原样保留）
const avatar = await client.media.requestAvatar(userId)

// 匹配封面：仅接受固定端点，按固定端点规则校验 track/key/revision，返回原始图片流
const matchCover = await client.media.requestMatchCover(trackId, coverKey, revision)
if (matchCover.status === 200) {
  // 读取 matchCover.body；无效参数本地返回 400，不发起请求
}

// 扫描 SSE：返回原始流式 Response，需调用方按 SSE 帧解析
const controller = new AbortController()
const sse = await client.media.openScanEvents({ libraryId, signal: controller.signal })
const reader = sse.body!.getReader()
const decoder = new TextDecoder()
// 逐块读取、按空行分帧；解析 event: snapshot / scan_progress、id:、data: JSON，
// 忽略以 ':' 开头的心跳注释。离开页面或切换账号时 cancel() 并 abort()。
controller.abort()
```

- 以上方法都会在令牌按 `expiresIn` 到期时主动刷新，并在收到 401 时单飞续期后重试一次；终态 401 清除会话并抛出 `MiuskApiError`。206/304/416 等音频与封面状态原样返回，不转换成异常。
- 调用方可传 `AbortSignal`；中止时以 `ABORTED` 失败（流读取被底层取消）。`login()` 切换账号、`logout()` 与 `dispose()` 会中止该会话的所有在途直连请求与已返回的流式响应体，旧流不会继续以旧账号身份读取。
- 浏览器 `EventSource` 不能设置 `Authorization`，因此扫描进度使用带 Bearer 的流式 `fetch`；`openScanEvents` 返回原始 `Response` 而不解析事件，重连时重新调用即可拿到新快照。
- 原生 `<audio src>` / `<img>` 无法附带 Bearer 头时，音频使用下面的播放票据；封面可先经 `requestArtwork` 取回字节再交给 `URL.createObjectURL`，不要拼入登录令牌。

## 原生播放票据（可选）

`createPlaybackTicket(trackId)` 通过 Bearer 向 `POST /api/v1/tracks/{id}/playback-ticket` 申请单曲短时票据，返回与客户端同基址的 `url` 和 `expiresAt`（Unix 毫秒）：

```ts
const source = await client.media.createPlaybackTicket(trackId)
// source.url = `${client.baseUrl}/api/v1/playback/${ticket}`，不含登录令牌或查询串
audioElement.src = source.url // 后续可重复 Range/HEAD，不需要 Authorization
```

- URL 只包含短时随机不透明票据，不带 Bearer、刷新令牌或查询串；客户端只从服务端返回的 `ticket` 与私有 `baseUrl` 拼接，不接受服务端返回的任意 URL。
- 票据绑定单曲、账号与登录会话，默认 120 秒过期；服务端进程内有界存储（最多 1024 条，重启即丢失，多实例部署需粘性会话或每次重新申请）。每次 GET/HEAD 都会重新校验过期、会话未吊销、账号启用且仍具 `LIBRARY_READ`。
- 票据专用路径只提供原始音频的 GET/HEAD，复用现有 Range、ETag 与源文件安全检查；查询参数（`format`、`maxBitRate`、`timeOffset`、`verify` 等）一律忽略，不能通过票据转码、校验或其他接口提权，也不能当 Bearer 使用。票据签发响应与播放响应（含 HEAD、206 与 416）统一为 `Cache-Control: private, no-store`，避免缓存绕过到期与撤销；普通音频仍为 `private, max-age=3600`。
- 过期、登出、会话撤销、改密、账号禁用或权限变化后，新的请求返回 401 `PLAYBACK_TICKET_INVALID`（权限缺失为 403）。已发出的字节、浏览器/代理已缓存内容或正在传输中的响应不会被追回，撤销只阻止后续请求；票据不是 DRM。到期前可提前重新申请并替换 `src`，遇到 401/403/404 应重新申请，不要无限重试旧 URL。
- 客户端不记录票据；服务端访问日志把 `/api/v1/playback/<ticket>` 脱敏为 `/api/v1/playback/<redacted>`。票据位于 URL 路径，反向代理、CDN 或浏览器历史仍可能各自记录，部署时应配置路径脱敏；不要把票据放入查询串或分享给他人。

## 会话与错误语义

- `login()` 只在 `connectMiuskServer()` 探测到兼容主版本后可用；登录成功返回 `UserProfileResponse`，令牌仅保存在客户端私有内存中，不对外暴露。
- `me()` 与后续受保护请求在访问令牌按 `expiresIn` 到期时主动刷新；收到 401 时刷新一次并最多重试一次。并发刷新只发起一次，迟到的旧 401 直接复用新令牌；403 不刷新。
- 刷新响应必须保持同一 `sessionId` 与 `user.id`，否则清理会话并返回 `SESSION_MISMATCH`。凭据失效、终端 401 或登出会清理本地令牌。网络错误、限流和服务端临时故障保留会话，后续请求可再次续期。普通 JSON 请求默认超时 15 秒。
- 登录、账号切换、登出或 `dispose()` 会使旧代次请求在完成时以 `STALE_SESSION` / `CLIENT_DISPOSED` 失败，迟到结果不会写回状态，也不会返回旧账号数据。
- `logout()` 先清理本地会话，再尽力调用服务端登出接口；访问令牌已过期或登出返回 401 时会安全续期后再撤销（已在途的刷新会复用，不重复使用旧刷新令牌）。返回值区分 `revoked`、`not-authenticated` 与 `failed`（携带 `MiuskApiError`），远端失败不会恢复本地令牌，也不会清理更新的登录会话。
- `MiuskApiError.status` 为 HTTP 状态码或 `0`，`code` 为服务端错误码或稳定客户端错误码（如 `NETWORK_ERROR`、`REDIRECT_BLOCKED`、`INVALID_RESPONSE`、`NOT_AUTHENTICATED`、`STALE_SESSION`、`TIMEOUT`、`ABORTED`），`requestId` 来自响应体或 `X-Request-Id` 响应头。

## 安全边界

- 探测成功只表示服务端声明了共同的原生 API 主版本，不代表 TLS 证书或服务器身份已获用户信任；调用方仍需让用户确认服务器地址并隔离不同服务器的账号。
- 所有请求使用 `credentials: 'omit'`、`redirect: 'manual'`、`cache: 'no-store'`；登录与刷新不带 `Authorization`。遇到 3xx、`opaqueredirect` 或状态 0 响应直接返回 `REDIRECT_BLOCKED`，不跟随跨源重定向、不携带 Cookie。
- 客户端不直接读写存储，访问令牌只存在于内存。Web 使用可选的会话恢复接口，把刷新令牌保存在当前标签页的 `sessionStorage`，以便刷新页面后恢复，不把令牌写入 `localStorage`、Cookie、URL 或日志。
- 静态 Web 域名第一次连接时默认同源探测可能失败，用户需在登录/注册页明确选择并确认服务器；跨源需服务端 CORS，HTTPS 页面访问 HTTP 局域网服务器受混合内容限制。Cloudflare Workers Static Assets、Ktor `MIUSK_WEB_DIR` 等部署边界与限制见 [`docs/development.md`](../../docs/development.md)；受限环境应明确失败或提示部署指引，不静默降级。

## 校验与真实 Ktor 冒烟

```bash
bun run typecheck:api-client
bun run test:api-client
bash packages/api-client/scripts/smoke-ktor.sh
```

最后一个命令会构建并启动隔离的 Ktor 服务（随机本机端口、临时数据目录、临时曲目与封面、测试专用密钥与关闭限流），注册临时测试账号并真实走通探测、状态、登录、按 `expiresIn` 与 401 续期、错误映射、资料更新、改密换令牌与旧令牌失效、会话与当前设备撤销、审计过滤、临时管理员用户 CRUD、扫描与曲库管理（仅在临时音乐目录内创建/更新）、已迁移业务接口、曲目选择与元数据/媒体/资料/头像/歌词/写回（仅临时文件）、在线来源空配置与安全错误（仅本地路径，不连接或安装外部插件）、直连音频 Range、封面 ETag/304、扫描 SSE、播放票据原文件 Range/参数隔离、登出后票据与令牌撤销；结束后关闭服务并删除临时目录，不接触真实账号或数据。
