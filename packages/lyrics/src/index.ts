export {
  parseLyrics,
  type LrcLine,
  type LrcWord,
  type LyricVoiceRole,
  type ParsedLyricLine,
  type ParsedLyricWord,
  type ParsedLyrics,
} from './lrc'
export {
  buildLyricsTimeline,
  findActiveLyricIndexes,
  lineActivity,
  type LyricLine,
  type LyricLineActivity,
  type LyricWord,
} from './lyrics-timeline'
export type { AudioSource } from './playback-clock'
export {
  Lyrics,
  type LyricsCssVariables,
  type LyricsHandle,
  type LyricsProps,
  type LyricsStyle,
} from './synced-lyrics'
