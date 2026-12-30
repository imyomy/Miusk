import {
  type CSSProperties,
  type Ref,
  memo,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { LyricRow } from './lyric-row'
import {
  buildDisplayLines,
  findActiveLyricIndex,
  lineActivity,
  type LyricLine,
} from './lyrics-timeline'
import {
  type AudioSource,
  type ClockSnapshot,
  resolveAudioElement,
  subscribeAudioClock,
  readAudioTimeMs,
} from './playback-clock'

export interface LyricsCssVariables {
  '--miusk-lc-font-size'?: string
  '--miusk-lc-font-weight'?: number | string
  '--miusk-lc-line-height'?: number | string
  '--miusk-lc-line-gap'?: string
  '--miusk-lc-active-color'?: string
  '--miusk-lc-inactive-opacity'?: number | string
  '--miusk-lc-past-blur'?: string
  '--miusk-lc-translation-size'?: string
  '--miusk-lc-translation-weight'?: number | string
  '--miusk-lc-romanization-size'?: string
  '--miusk-lc-romanization-weight'?: number | string
}

export type LyricsStyle = CSSProperties & LyricsCssVariables

export interface LyricsHandle {
  scrollToCurrent: () => void
}

export interface LyricsProps {
  ref?: Ref<LyricsHandle>
  className?: string
  style?: LyricsStyle
  fontSize?: number | string
  pastBlur?: number | string
  fontWeight?: number | string
  activeColor?: string
  showTranslation?: boolean
  showRomanization?: boolean
  blurPlayedLines?: boolean
  /** Fraction of the viewport above the current line, between 0 and 1. */
  alignPosition?: number
  onSeek?: (seconds: number) => void
  lines: LyricLine[]
  audio: AudioSource
}

function toCssLength(value?: number | string): string | undefined {
  if (typeof value === 'number') {
    return Number.isFinite(value) && value >= 0 ? `${value}px` : undefined
  }
  if (typeof value === 'string') {
    const trimmed = value.trim()
    return trimmed ? trimmed : undefined
  }
  return undefined
}

function isZeroCssLength(value?: number | string): boolean {
  if (typeof value === 'number') {
    return Number.isFinite(value) && value <= 0
  }
  if (typeof value === 'string') {
    return /^0+(?:\.0+)?(?:[a-z%]+)?$/i.test(value.trim())
  }
  return false
}

export function resolveLyricsAppearance({
  style,
  fontSize,
  pastBlur,
  fontWeight,
  activeColor,
  blurPlayedLines = true,
  anchor,
}: {
  style?: LyricsStyle
  fontSize?: number | string
  pastBlur?: number | string
  fontWeight?: number | string
  activeColor?: string
  blurPlayedLines?: boolean
  anchor: number
}): {
  blurEnabled: boolean
  rootStyle: LyricsStyle & { '--miusk-lc-anchor': number }
} {
  const blurEnabled = blurPlayedLines && !isZeroCssLength(pastBlur)
  const rootStyle: LyricsStyle & { '--miusk-lc-anchor': number } = {
    ...style,
    '--miusk-lc-anchor': anchor,
  }

  const resolvedFontSize = toCssLength(fontSize)
  if (resolvedFontSize !== undefined) {
    rootStyle['--miusk-lc-font-size'] = resolvedFontSize
  }

  const resolvedPastBlur = toCssLength(pastBlur)
  if (resolvedPastBlur !== undefined) {
    rootStyle['--miusk-lc-past-blur'] = resolvedPastBlur
  }

  if (typeof fontWeight === 'number') {
    if (Number.isFinite(fontWeight) && fontWeight > 0) {
      rootStyle['--miusk-lc-font-weight'] = fontWeight
    }
  } else if (typeof fontWeight === 'string') {
    const trimmed = fontWeight.trim()
    if (trimmed) {
      rootStyle['--miusk-lc-font-weight'] = trimmed
    }
  }

  if (typeof activeColor === 'string') {
    const trimmed = activeColor.trim()
    if (trimmed) {
      rootStyle['--miusk-lc-active-color'] = trimmed
    }
  }

  return { blurEnabled, rootStyle }
}

const IDLE_SNAPSHOT: ClockSnapshot = {
  timeMs: 0,
  playbackRate: 1,
  running: false,
}

interface PositionState {
  activeIndexes: number[]
  primaryIndex: number
  pastCount: number
  timeMs: number
}

function readPosition(
  lines: readonly LyricLine[],
  timeMs: number,
): PositionState {
  return { ...lineActivity(lines, timeMs), timeMs }
}

function isSamePosition(prev: PositionState, next: PositionState): boolean {
  if (
    prev.primaryIndex !== next.primaryIndex ||
    prev.pastCount !== next.pastCount ||
    prev.activeIndexes.length !== next.activeIndexes.length
  ) {
    return false
  }
  for (let i = 0; i < prev.activeIndexes.length; i++) {
    if (prev.activeIndexes[i] !== next.activeIndexes[i]) return false
  }
  return true
}

function isDifferentLyrics(
  prev: readonly LyricLine[],
  next: readonly LyricLine[],
): boolean {
  if (prev === next) return false
  if (prev.length !== next.length) return true
  if (prev.length === 0) return false
  const prevFirst = prev[0]
  const nextFirst = next[0]
  const prevLast = prev[prev.length - 1]
  const nextLast = next[next.length - 1]
  return (
    prevFirst.timeMs !== nextFirst.timeMs ||
    prevFirst.words[0]?.word !== nextFirst.words[0]?.word ||
    prevLast.timeMs !== nextLast.timeMs ||
    prevLast.words[0]?.word !== nextLast.words[0]?.word
  )
}

export const Lyrics = memo(function Lyrics({
  ref,
  lines: sourceLines,
  className,
  style,
  fontSize,
  pastBlur,
  fontWeight,
  activeColor,
  showTranslation = true,
  showRomanization = true,
  blurPlayedLines = true,
  alignPosition = 0.3,
  onSeek,
  audio,
}: LyricsProps) {
  const lines = useMemo(() => buildDisplayLines(sourceLines), [sourceLines])
  const anchor = Number.isFinite(alignPosition)
    ? Math.min(1, Math.max(0, alignPosition))
    : 0.3
  const { blurEnabled, rootStyle } = resolveLyricsAppearance({
    style,
    fontSize,
    pastBlur,
    fontWeight,
    activeColor,
    blurPlayedLines,
    anchor,
  })
  const viewport = useRef<HTMLDivElement>(null)
  const [resolvedAudio, setResolvedAudio] = useState<HTMLMediaElement | null>(
    () => resolveAudioElement(audio),
  )
  const [position, setPosition] = useState<PositionState>(() =>
    readPosition(lines, resolvedAudio ? readAudioTimeMs(resolvedAudio) : 0),
  )

  let targetIndex = position.primaryIndex
  if (targetIndex < 0 && lines.length > 0) {
    let fallbackIndex = findActiveLyricIndex(lines, position.timeMs)
    while (fallbackIndex >= 0 && lines[fallbackIndex]?.background) {
      fallbackIndex--
    }
    targetIndex = Math.max(0, fallbackIndex)
  }

  const anchorRef = useRef(anchor)
  const targetIndexRef = useRef(targetIndex)
  const linesRef = useRef(lines)
  const positionRef = useRef(position)
  const wordSubscribersRef = useRef(
    new Set<(snapshot: ClockSnapshot, force: boolean) => void>(),
  )
  const getSnapshotRef = useRef<() => ClockSnapshot>(() => IDLE_SNAPSHOT)
  const resumeTimer = useRef(0)
  const initial = useRef(true)
  const lastScrollTop = useRef<number | null>(null)

  const subscribeWordSync = useCallback(
    (listener: (snapshot: ClockSnapshot, force: boolean) => void) => {
      const listeners = wordSubscribersRef.current
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    [],
  )
  const getSnapshot = useCallback(() => getSnapshotRef.current(), [])

  const follow = useCallback((smooth: boolean, layoutOnly = false) => {
    const el = viewport.current
    if (!el || el.hasAttribute('data-browsing')) return
    const row = el.children[targetIndexRef.current]
    if (!(row instanceof HTMLElement)) return
    const top = row.offsetTop - el.clientHeight * anchorRef.current
    // ResizeObserver also fires when an unrelated row changes height.
    if (layoutOnly && lastScrollTop.current === top) return
    lastScrollTop.current = top
    const reduceMotion = typeof matchMedia === 'function' &&
      matchMedia('(prefers-reduced-motion: reduce)').matches
    const nearby = Math.abs(top - el.scrollTop) <= el.clientHeight
    el.scrollTo({
      top,
      behavior: smooth && nearby && !reduceMotion ? 'smooth' : 'instant',
    })
  }, [])

  const stopBrowsing = useCallback(() => {
    window.clearTimeout(resumeTimer.current)
    viewport.current?.removeAttribute('data-browsing')
  }, [])
  const scrollToCurrent = useCallback(() => {
    stopBrowsing()
    follow(true)
  }, [stopBrowsing, follow])
  useImperativeHandle(ref, () => ({ scrollToCurrent }), [scrollToCurrent])

  // Refs attached in the same commit are available before paint.
  useLayoutEffect(() => {
    const next = resolveAudioElement(audio)
    if (next !== resolvedAudio) {
      setResolvedAudio(next)
    }
  })

  // A ref assignment alone cannot re-render a memoized Lyrics. Retry only
  // while waiting for a dynamic source, never for an intentionally null prop.
  useEffect(() => {
    if (!audio || resolvedAudio) return
    const timer = window.setInterval(() => {
      const element = resolveAudioElement(audio)
      if (element) {
        window.clearInterval(timer)
        setResolvedAudio(element)
      }
    }, 100)
    return () => window.clearInterval(timer)
  }, [audio, resolvedAudio])

  useLayoutEffect(() => {
    if (isDifferentLyrics(linesRef.current, lines)) {
      if (!viewport.current?.hasAttribute('data-browsing')) {
        stopBrowsing()
        initial.current = true
      }
    }
    linesRef.current = lines
    const next = readPosition(
      lines,
      resolvedAudio ? readAudioTimeMs(resolvedAudio) : 0,
    )
    // Equal counts can represent different completed rows after a timeline edit.
    if (!isSamePosition(positionRef.current, next) || next.timeMs !== positionRef.current.timeMs) {
      positionRef.current = next
      setPosition(next)
    }
  }, [lines, resolvedAudio, stopBrowsing])

  useLayoutEffect(() => {
    anchorRef.current = anchor
    targetIndexRef.current = targetIndex
    // Wait for the position read from the new timeline before scrolling.
    if (!isSamePosition(positionRef.current, position)) return
    follow(!initial.current)
    initial.current = !resolvedAudio
  }, [
    targetIndex,
    position.primaryIndex,
    showTranslation,
    showRomanization,
    anchor,
    lines,
    resolvedAudio,
    follow,
  ])

  useEffect(() => {
    const el = viewport.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const resize = new ResizeObserver(() => follow(false, true))
    resize.observe(el)
    for (const child of el.children) resize.observe(child)
    return () => resize.disconnect()
  }, [lines, follow])

  useEffect(() => {
    const el = viewport.current
    if (!el) return
    let touching = false
    const resumeLater = () => {
      if (!el.hasAttribute('data-browsing') || touching) return
      window.clearTimeout(resumeTimer.current)
      resumeTimer.current = window.setTimeout(scrollToCurrent, 3000)
    }
    const start = () => {
      touching = true
      el.setAttribute('data-browsing', '')
      window.clearTimeout(resumeTimer.current)
    }
    const release = () => {
      touching = false
      resumeLater()
    }
    const browse = () => {
      el.setAttribute('data-browsing', '')
      resumeLater()
    }
    const keyboard = (event: KeyboardEvent) => {
      if (['Tab', 'ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' '].includes(event.key)) {
        browse()
      }
    }
    const controller = new AbortController()
    const options = { passive: true, signal: controller.signal }
    el.addEventListener('touchstart', start, options)
    el.addEventListener('touchend', release, options)
    el.addEventListener('touchcancel', release, options)
    el.addEventListener('wheel', browse, options)
    el.addEventListener('keydown', keyboard, options)
    el.addEventListener('scroll', resumeLater, options)
    return () => {
      controller.abort()
      window.clearTimeout(resumeTimer.current)
    }
  }, [scrollToCurrent])

  useEffect(() => {
    const applyPosition = (timeMs: number) => {
      const next = readPosition(linesRef.current, timeMs)
      if (!isSamePosition(positionRef.current, next)) {
        positionRef.current = next
        setPosition(next)
      }
    }

    if (!resolvedAudio) {
      getSnapshotRef.current = () => IDLE_SNAPSHOT
      applyPosition(0)
      return
    }

    const clock = subscribeAudioClock(resolvedAudio, {
      onTick: (snapshot) => {
        applyPosition(snapshot.timeMs)
      },
      onSync: (snapshot, force) => {
        viewport.current?.toggleAttribute('data-running', snapshot.running)
        applyPosition(snapshot.timeMs)
        for (const listener of wordSubscribersRef.current) {
          listener(snapshot, force)
        }
      },
    })
    getSnapshotRef.current = clock.getSnapshot

    const el = viewport.current
    return () => {
      el?.removeAttribute('data-running')
      clock.dispose()
      getSnapshotRef.current = () => IDLE_SNAPSHOT
    }
  }, [resolvedAudio])

  useEffect(() => {
    const el = viewport.current
    if (!el || !blurEnabled || typeof IntersectionObserver === 'undefined') {
      return
    }
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            entry.target.removeAttribute('data-far')
          } else {
            entry.target.setAttribute('data-far', '')
          }
        }
      },
      {
        root: el,
        rootMargin: '200px 0px',
        threshold: 0,
      },
    )
    for (const child of el.children) {
      observer.observe(child)
    }
    return () => {
      observer.disconnect()
      for (const child of el.children) {
        child.removeAttribute('data-far')
      }
    }
  }, [lines, blurEnabled])

  const seekLine = useCallback((i: number) => {
    // Seeking another voice in the same duet can leave the primary index unchanged.
    stopBrowsing()
    const next = lineActivity(lines, lines[i].timeMs)
    if (next.primaryIndex === targetIndexRef.current) follow(true)
    const seconds = lines[i].timeMs / 1000
    if (onSeek) onSeek(seconds)
    else if (resolvedAudio) resolvedAudio.currentTime = seconds
  }, [lines, onSeek, resolvedAudio, stopBrowsing, follow])

  const activeSet = new Set(position.activeIndexes)

  return (
    <div
      ref={viewport}
      className={className ? 'miusk-lc ' + className : 'miusk-lc'}
      data-blur={blurEnabled || undefined}
      style={rootStyle}
    >
      {lines.map((line, i) => (
        <LyricRow
          key={i}
          line={line}
          index={i}
          active={activeSet.has(i)}
          past={line.endTimeMs <= position.timeMs}
          showRomanization={showRomanization}
          showTranslation={showTranslation}
          onSeek={seekLine}
          getSnapshot={getSnapshot}
          subscribe={subscribeWordSync}
        />
      ))}
    </div>
  )
})
