import type { ApiErrorResponse } from './auth'
import { formatAuthError } from './auth'

export type LibrarySourceType =
  | 'LOCAL_FS'
  | 'PLUGIN_WEBDAV'
  | 'PLUGIN_RSS'
  | 'PLUGIN_REMOTE'

export type MediaType = 'MUSIC' | 'PODCAST' | 'AUDIOBOOK'

export type StorageType = 'LOCAL' | 'REMOTE_CACHED' | 'REMOTE_STREAM'

export type MetadataSource = 'FILE_TAG' | 'PLUGIN_SCRAPE' | 'MANUAL'

export type WritebackStatus =
  | 'LIBRARY_ONLY'
  | 'SYNCED'
  | 'PENDING_WRITE'
  | 'WRITE_FAILED'
  | 'READ_ONLY'

export type LyricsSourceType =
  | 'EMBEDDED'
  | 'SIDECAR_LRC'
  | 'PLUGIN'
  | 'MANUAL'

export type ScanType = 'INCREMENTAL' | 'FULL' | 'TARGET_PATH'

export type ScanStatus =
  | 'QUEUED'
  | 'RUNNING'
  | 'COMPLETED'
  | 'FAILED'
  | 'CANCELLED'

export type ScanIssueSeverity = 'WARN' | 'ERROR'

export type ScanPhase =
  | 'DISCOVERING'
  | 'DIFFING'
  | 'PARSING'
  | 'FINALIZING'
  | 'COMPLETED'
  | 'FAILED'
  | 'CANCELLED'

export type SearchEntityType = 'TRACK' | 'ALBUM' | 'ARTIST'

export interface ArtistSplitConfig {
  enabled: boolean
  separators: string[]
  whitelist: string[]
  splitBracketedFeatures: boolean
}

export interface CreateLibraryRequest {
  name: string
  sourceType?: LibrarySourceType
  rootUri: string
  isReadonly?: boolean
  isEnabled?: boolean
}

export interface UpdateLibraryRequest {
  name?: string | null
  rootUri?: string | null
  isReadonly?: boolean | null
  isEnabled?: boolean | null
}

export interface LibraryResponse {
  id: string
  name: string
  sourceType: LibrarySourceType
  pluginId?: string | null
  rootUri: string
  isReadonly: boolean
  isEnabled: boolean
  trackCount: number
  isScanning: boolean
  lastScannedAt?: number | null
  createdAt: number
  updatedAt: number
}

export interface LibraryListResponse {
  libraries: LibraryResponse[]
}

export interface TriggerScanRequest {
  scanType?: ScanType
  targetSubPath?: string | null
}

export interface ScanJobResponse {
  id: string
  libraryId?: string | null
  scanType: ScanType
  status: ScanStatus
  triggerByUserId?: string | null
  totalFiles: number
  scannedFiles: number
  addedCount: number
  updatedCount: number
  unchangedCount: number
  missingCount: number
  errorCount: number
  startedAt?: number | null
  finishedAt?: number | null
  errorMessage?: string | null
}

export interface ScanIssueResponse {
  id: string
  scanJobId: string
  libraryId: string
  relativePath: string
  severity: ScanIssueSeverity
  code: string
  message: string
  createdAt: number
}

export interface ScanJobDetailResponse {
  job: ScanJobResponse
  issues: ScanIssueResponse[]
}

export interface ScanProgressEvent {
  jobId: string
  libraryId: string
  phase: ScanPhase
  status: ScanStatus
  totalFiles: number
  scannedFiles: number
  addedCount: number
  updatedCount: number
  unchangedCount: number
  missingCount: number
  errorCount: number
  currentPath?: string | null
  message?: string | null
  timestampMs: number
}

export interface ScanJobListResponse {
  jobs: ScanJobResponse[]
  activeScans: ScanProgressEvent[]
}

export interface ScanIssueListResponse {
  issues: ScanIssueResponse[]
}

export interface ScanEventSnapshot {
  activeScans: ScanProgressEvent[]
}

export interface LibraryStatsResponse {
  libraryCount: number
  trackCount: number
  albumCount: number
  artistCount: number
  genreCount: number
  totalDurationMs: number
  totalFileSizeBytes: number
  activeScanCount: number
}

export interface TrackResponse {
  id: string
  libraryId: string
  relativePath: string
  directoryPath: string
  mediaType: MediaType
  storageType: StorageType
  fileSize: number
  fileMtimeMs: number
  missingSince?: number | null
  title: string
  sortTitle: string
  albumId?: string | null
  albumTitle?: string | null
  displayArtist: string
  displayAlbumArtist?: string | null
  trackNumber?: number | null
  trackTotal?: number | null
  discNumber: number
  discTotal?: number | null
  discSubtitle?: string | null
  year?: number | null
  releaseDate?: string | null
  originalYear?: number | null
  bpm?: number | null
  comment?: string | null
  grouping?: string | null
  musicbrainzRecordingId?: string | null
  musicbrainzTrackId?: string | null
  durationMs: number
  bitrateKbps: number
  sampleRate?: number | null
  bitDepth?: number | null
  channels?: number | null
  containerFormat: string
  codec: string
  mimeType: string
  isLossless: boolean
  rgTrackGain?: number | null
  rgTrackPeak?: number | null
  rgAlbumGain?: number | null
  rgAlbumPeak?: number | null
  artworkId?: string | null
  artworkUrl?: string | null
  streamUrl: string
  hasEmbeddedCover: boolean
  hasLyrics: boolean
  metadataSource: MetadataSource
  writebackStatus: WritebackStatus
  lastWrittenAt?: number | null
  createdAt: number
  updatedAt: number
}

export interface TrackArtistCreditResponse {
  artistId: string
  name: string
  role: string
  subRole?: string | null
  position: number
}

export interface LyricsResponse {
  id: string
  trackId: string
  lang: string
  format: string
  isSynced: boolean
  content: string
  sourceType: LyricsSourceType
  providerId?: string | null
  isPrimary: boolean
  updatedAt: number
}

export interface LyricsListResponse {
  lyrics: LyricsResponse[]
}

export interface GenreResponse {
  id: string
  name: string
  trackCount: number
  albumCount: number
}

export interface GenreListResponse {
  genres: GenreResponse[]
}

export interface AlbumResponse {
  tagTitle?: string | null
  id: string
  title: string
  sortTitle: string
  displayArtist: string
  primaryArtistId?: string | null
  year?: number | null
  releaseDate?: string | null
  originalYear?: number | null
  originalDate?: string | null
  isCompilation: boolean
  discTotal: number
  trackCount: number
  totalDurationMs: number
  artworkId?: string | null
  artworkUrl?: string | null
  musicbrainzReleaseId?: string | null
  musicbrainzReleaseGroupId?: string | null
  createdAt: number
  updatedAt: number
}

export interface ArtistResponse {
  tagName?: string | null
  aliases?: string[]
  id: string
  name: string
  sortName: string
  artworkId?: string | null
  artworkUrl?: string | null
  customArtwork?: boolean
  biography?: string | null
  musicbrainzId?: string | null
  albumCount: number
  trackCount: number
  createdAt: number
  updatedAt: number
}

export interface ArtistAvatarEdit {
  image?: string
  artworkId?: string
  reset?: boolean
}

export interface ArtistAvatarCover {
  artworkId: string
  trackTitle: string
}

export interface TrackDetailResponse {
  track: TrackResponse
  album?: AlbumResponse | null
  credits: TrackArtistCreditResponse[]
  genres: GenreResponse[]
  lyrics: LyricsResponse[]
}

export interface AlbumDetailResponse {
  album: AlbumResponse
  artists: TrackArtistCreditResponse[]
  genres: GenreResponse[]
  tracks: TrackResponse[]
}

export interface ArtistDetailResponse {
  artist: ArtistResponse
  albums: AlbumResponse[]
  tracks: TrackResponse[]
}

export interface TrackPageResponse {
  items: TrackResponse[]
  total: number
  limit: number
  offset: number
}

export interface TrackSelectionFilters {
  q?: string
  libraryId?: string
  albumId?: string
  artistId?: string
  genreId?: string
  includeMissing?: boolean
}

export interface TrackSelectionRequest extends TrackSelectionFilters {
  excludeIds?: string[]
}

export interface TrackSelectionResponse {
  selectionId: string
  total: number
}

export interface TrackSelectionItem {
  track: TrackResponse
  revision: number
}

export interface TrackSelectionPageRequest {
  selectionId: string
  offset?: number
  limit?: number
}

export interface TrackSelectionPageResponse {
  items: TrackSelectionItem[]
  total: number
  offset: number
  nextOffset?: number | null
}

export interface AlbumPageResponse {
  items: AlbumResponse[]
  total: number
  limit: number
  offset: number
}

export interface ArtistPageResponse {
  items: ArtistResponse[]
  total: number
  limit: number
  offset: number
}

export interface LyricsSearchMatch {
  lyricsId: string
  language: string
  snippet: string
  startTimeMs?: number | null
  highlights: { start: number; end: number }[]
}

export interface TrackSearchMetadata {
  albumTitle?: string | null
  genres: string[]
  matches: { field: string; value: string }[]
  lyricsMatch?: LyricsSearchMatch | null
}

export interface SearchResponse {
  trackMetadata?: Record<string, TrackSearchMetadata>
  suggestions?: string[]
  query: string
  artists: ArtistResponse[]
  albums: AlbumResponse[]
  tracks: TrackResponse[]
}

const LIBRARY_ERROR_MESSAGES: Record<string, string> = {
  LIBRARY_NOT_FOUND: '未找到目标曲库',
  LIBRARY_PATH_CONFLICT: '该本地目录路径已被其他曲库占用',
  SCAN_ALREADY_RUNNING: '该曲库正在扫描中，请稍后再试',
  SCAN_IN_PROGRESS: '曲库正在扫描中，暂时无法删除',
  SCAN_NOT_RUNNING: '当前没有正在进行的扫描任务',
  SCAN_JOB_NOT_FOUND: '未找到指定的扫描任务',
  METADATA_VERSION_CONFLICT: '元数据已更新，请重新加载后再保存',
  TRACK_SELECTION_EXPIRED: '所选曲目已失效，请重新全选',
  CATALOG_INVALID: '无法读取插件目录，请检查链接或目录文件',
  CATALOG_UNTRUSTED: '插件目录签名无效，请向发布者核对链接',
  SCRAPE_EXPIRED: '结果已失效，请重新搜索',
  PROVIDER_FAILED: '音乐源暂时不可用，请重试',
  PROVIDER_DENIED: '音乐源拒绝了本次访问',
  PROVIDER_TIMEOUT: '音乐源响应超时，请重试',
  PROVIDER_LIMITED: '音乐源限制了请求频率，请稍后再试',
  TAG_FILE_CHANGED: '音频文件已变动，请重新扫描曲库后再写回',
  TAG_READ_ONLY: '只能写回已启用、可写的本地曲库',
  TAG_SCAN_ACTIVE: '曲库正在扫描，请在完成后再写回',
  TAG_UNSUPPORTED: '目前支持写回标准 FLAC、MP3 和 RIFF WAV 文件',
  TAG_WRITE_FAILED: '写回失败。请检查文件权限、可用空间和标签格式',
  TAG_DATE_PRECISION: 'ID3v2.3 无法精确写回年月日期，请使用完整日期或年份',
  TAG_COMMENT_AMBIGUOUS: '音频包含多个无法区分的备注帧，无法安全写回备注',
  TAG_COMMENT_PROTECTED: '音频备注带有描述信息，已保护，无法安全覆盖',
  TAG_RECOVERY_REQUIRED: '自动恢复失败，请检查同目录备份',
  INVALID_METADATA: '元数据字段或操作无效',
  TRACK_NOT_FOUND: '未找到目标曲目',
  PLAY_EVENT_CONFLICT: '播放事件编号已用于其他播放记录',
  AUDIO_SOURCE_CHANGED: '音频文件已变动，请重试',
  AUDIO_QUALITY_UNAVAILABLE: '无法提供请求的音频格式或音质',
  AUDIO_TRANSCODE_FAILED: '音频转码失败或编码器繁忙',
  PLAYBACK_TICKET_INVALID: '播放链接已失效，请重新播放',
  TRACK_FILE_MISSING: '音频文件不存在或已离线',
  ALBUM_NOT_FOUND: '未找到目标专辑',
  ARTIST_NOT_FOUND: '未找到目标艺术家',
  ARTIST_AVATAR_COVER_INVALID: '此封面已不属于该艺术家的歌曲，请重新选择',
  ARTWORK_NOT_FOUND: '未找到目标封面图片',
  PLAYLIST_NOT_FOUND: '未找到目标歌单',
  PLAYLIST_FORBIDDEN: '无权访问或修改该歌单',
  DEVICE_ID_REQUIRED: '当前会话缺少设备标识，请重新登录后再同步下载记录',
  DOWNLOAD_NOT_FOUND: '未找到目标设备的下载副本记录',
  DOWNLOAD_VERSION_CONFLICT: '下载副本版本冲突，请刷新后重试',
}

export function formatLibraryError(error: ApiErrorResponse): string {
  if (error.code === 'TAG_RECOVERY_REQUIRED') {
    const backup = error.message.match(/\.miusk-\d+\.bak/)?.[0]
    if (backup) return LIBRARY_ERROR_MESSAGES.TAG_RECOVERY_REQUIRED + ' ' + backup
  }
  return LIBRARY_ERROR_MESSAGES[error.code] ?? formatAuthError(error)
}

const SCAN_STATUS_LABELS: Record<ScanStatus, string> = {
  QUEUED: '排队中',
  RUNNING: '扫描中',
  COMPLETED: '已完成',
  FAILED: '失败',
  CANCELLED: '已取消',
}

export function formatScanStatus(status: ScanStatus): string {
  return SCAN_STATUS_LABELS[status] ?? status
}

const SCAN_PHASE_LABELS: Record<ScanPhase, string> = {
  DISCOVERING: '正在遍历文件',
  DIFFING: '正在增量比对',
  PARSING: '正在解析标签',
  FINALIZING: '正在更新索引',
  COMPLETED: '扫描完成',
  FAILED: '扫描失败',
  CANCELLED: '扫描已取消',
}

export function formatScanPhase(phase: ScanPhase): string {
  return SCAN_PHASE_LABELS[phase] ?? phase
}

const SCAN_TYPE_LABELS: Record<ScanType, string> = {
  INCREMENTAL: '增量扫描',
  FULL: '全量扫描',
  TARGET_PATH: '指定路径',
}

export function formatScanType(scanType: ScanType): string {
  return SCAN_TYPE_LABELS[scanType] ?? scanType
}

const LIBRARY_SOURCE_TYPE_LABELS: Record<LibrarySourceType, string> = {
  LOCAL_FS: '本地目录',
  PLUGIN_WEBDAV: 'WebDAV',
  PLUGIN_RSS: 'RSS 订阅',
  PLUGIN_REMOTE: '远程源',
}

export function formatLibrarySourceType(sourceType: LibrarySourceType): string {
  return LIBRARY_SOURCE_TYPE_LABELS[sourceType] ?? sourceType
}

export type MetadataField =
  | 'artists' | 'albumTitle' | 'albumArtists' | 'artworkId'
  | 'title' | 'sortTitle' | 'genres' | 'trackNumber' | 'trackTotal'
  | 'discNumber' | 'discTotal' | 'discSubtitle' | 'year' | 'originalYear'
  | 'releaseDate' | 'bpm' | 'grouping' | 'comment' | 'musicbrainzRecordingId' | `custom.${string}`

export type ScrapingMode = 'DISABLED' | 'FILL_MISSING' | 'PREFER_FILE' | 'PREFER_ONLINE'

export interface ScrapingPolicy {
  mode: ScrapingMode
  fields?: Partial<Record<MetadataField, ScrapingMode>>
}

export type MetadataValues = Partial<Record<MetadataField, string | number | string[] | null>>

export interface TrackMetadata {
  revision: number
  values: MetadataValues
  fileValues: MetadataValues
  lockedFields: MetadataField[]
  sources: Partial<Record<MetadataField, MetadataSource>>
}

export interface MetadataPatch {
  targetAlbumId?: string
  revision: number
  changes?: MetadataValues
  clear?: MetadataField[]
  lock?: MetadataField[]
  unlock?: MetadataField[]
  restore?: MetadataField[]
}

export interface TrackBatchRequest { ids: string[] }
export interface MetadataBatchRequest { patches: Record<string, MetadataPatch> }
export type MetadataBatchResponse = Record<string, TrackMetadata>

export type WritebackField = Exclude<MetadataField, `custom.${string}` | 'musicbrainzRecordingId'> | 'lyrics'
export interface WritebackRequest { revision: number; fields: WritebackField[] }
export interface WritebackResult { backup: string }

export type EntityProfileKind = 'albums' | 'artists'

export interface EntityProfile {
  revision: number
  values: Record<string, string>
  originals: Record<string, string>
  lockedFields: string[]
  trackCount: number
  tracks: { id: string; title: string; disc: number; artist: string }[]
  preview: string
}

export interface ProfileEdit {
  revision: number
  preview: string
  changes: Record<string, string>
  restore: string[]
}

export interface WritebackError {
  code: string
  message: string
}

export interface TrackMedia {
  originalLyrics?: string | null
  writebackStatus: WritebackStatus
  pendingTags: WritebackField[]
  lyrics: string
  revision: number
  artworkId?: string | null
  albumRevisions: Record<string, number>
  writebackError?: WritebackError | null
}

export interface TrackCoverEdit {
  revision: number
  albumRevisions?: Record<string, number> | null
  image?: string | null
  remove?: boolean
  useCurrent?: boolean
}

export interface LyricsEdit {
  revision: number
  content: string
  restore?: boolean
}

export interface MetadataProvider {
  id: string
  name: string
  capabilities: string[]
  version: string
}

export interface PluginCatalogRequest {
  url: string
}

export interface PluginCatalogPreview {
  catalogId: string
  plugins: (MetadataProvider & { apiVersion: number; hosts: string[] })[]
}

export interface PluginInstallRequest {
  catalogId: string
  ids: string[]
}

export interface ProviderSettings {
  enabledIds: string[]
  defaultId: string | null
}

export interface MetadataProviders {
  sources: MetadataProvider[]
  settings: ProviderSettings
}

export interface TrackMatch {
  cover: boolean
  candidateId: string
  tags: MetadataValues
  durationMs: number | null
}

export interface ScrapeSearchRequest {
  revision: number
  providerId: string
  keyword: string
  page: number
}

export interface ScrapeResolveRequest {
  revision: number
  candidateId: string
}

export interface ResolvedMatch {
  resultId: string
  tags: MetadataValues
  cover: boolean
  sameCover: boolean
  lyrics: string | null
  warnings: string[]
}

export interface ScrapePreviewRequest {
  revision: number
  choices: Record<string, string>
}

export interface MatchPreview {
  previewId: string
  changes: MetadataValues & { lyrics?: boolean }
}

export interface ScrapeApplyRequest {
  revision: number
  previewId: string
}

export type BatchMatchRule = 'FILL' | 'OVERWRITE'
export type BatchMatchFields = Partial<Record<MetadataField | 'lyrics', BatchMatchRule>>

export interface BatchMatchRequest {
  providerId: string
  fields: BatchMatchFields
  filename: boolean
  revision?: number
}

export interface BatchMatchResult {
  status: 'READY' | 'SKIPPED' | 'UNMATCHED' | 'AMBIGUOUS' | 'UNCHANGED' | 'UNAVAILABLE'
  revision: number
  previewId: string | null
  candidate: MetadataValues | null
  before: MetadataValues
  coverDigest?: string | null
  changes: MatchPreview['changes']
  lyrics: string | null
}

export interface PlaybackTicketResponse {
  ticket: string
  expiresAt: number
}

export interface AudioStreamQuery {
  format?: 'raw' | 'mp3' | 'opus'
  maxBitRate?: number
  timeOffset?: number
  verify?: 'sha256'
}

export interface AudioDeliveryHeaders {
  'x-miusk-delivery': 'original' | 'transcoded'
  'x-miusk-bitrate-kbps'?: string
  'x-miusk-source-sha256'?: string
}
