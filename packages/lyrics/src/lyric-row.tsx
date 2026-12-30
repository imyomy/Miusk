import { memo, useLayoutEffect, useRef } from 'react'
import type { DisplayLine } from './lyrics-timeline'
import {
  syncWordAnimations,
  wordRevealKeyframes,
  type ClockSnapshot,
  type WordAnimationItem,
} from './playback-clock'

interface TimedProps {
  line: DisplayLine
  getSnapshot: () => ClockSnapshot
  subscribe: (
    listener: (snapshot: ClockSnapshot, force: boolean) => void,
  ) => () => void
}

interface RowProps extends TimedProps {
  index: number
  active: boolean
  past: boolean
  showRomanization: boolean
  showTranslation: boolean
  onSeek: (index: number) => void
}

const breakKeyframes: Keyframe[] = [
  { opacity: 'var(--miusk-lc-inactive-opacity, 0.4)', scale: 1 },
  { opacity: 1, scale: 1.2, offset: 0.5 },
  { opacity: 1, scale: 1 },
]

export const LyricRow = memo(function LyricRow({
  line, index, active, past, showRomanization, showTranslation, onSeek, getSnapshot, subscribe,
}: RowProps) {
  const text = active && (line.isWordSynced ?? line.words.length > 1)
    ? <TimedWords line={line} getSnapshot={getSnapshot} subscribe={subscribe} />
    : line.words.map(word => word.word).join('')

  if (line.instrumental) {
    return (
      <div className="miusk-lc-break" aria-hidden="true" data-active={active || undefined}>
        {text}
      </div>
    )
  }

  return (
    <button
      type="button"
      onClick={() => onSeek(index)}
      aria-current={active || undefined}
      data-past={past || undefined}
      data-voice={line.voice}
      data-background={line.background ? '' : undefined}
      data-role={line.role}
      className="miusk-lc-row"
    >
      {showRomanization && line.romanization && (
        <span dir="auto" className="miusk-lc-romanization">{line.romanization}</span>
      )}
      <span dir="auto" className="miusk-lc-text">{text}</span>
      {showTranslation && line.translation && (
        <span dir="auto" className="miusk-lc-translation">{line.translation}</span>
      )}
    </button>
  )
})

function TimedWords({
  line,
  getSnapshot,
  subscribe,
}: TimedProps) {
  const text = useRef<HTMLSpanElement>(null)
  useLayoutEffect(() => {
    const container = text.current
    if (!container) return
    if (typeof container.animate !== 'function') return
    const elements = container.children
    const keyframes = line.instrumental ? breakKeyframes : wordRevealKeyframes()
    const items: Array<WordAnimationItem & { animation: Animation }> =
      line.words.map((word, i) => {
        const delay = word.timeMs - line.timeMs
        const duration = Math.max(1, word.endTimeMs - word.timeMs)
        return {
          animation: elements[i].animate(keyframes, {
            delay,
            duration,
            fill: 'both',
          }),
          endOffset: delay + duration,
        }
      })
    if (!line.instrumental) container.setAttribute('data-reveal', '')
    syncWordAnimations(items, line.timeMs, getSnapshot(), true)
    const unsubscribe = subscribe((snapshot, force) => {
      syncWordAnimations(items, line.timeMs, snapshot, force)
    })
    return () => {
      unsubscribe()
      container.removeAttribute('data-reveal')
      for (const item of items) item.animation.cancel()
    }
  }, [line, getSnapshot, subscribe])
  return (
    <span ref={text}>
      {line.words.map((word, i) => (
        <span className="miusk-lc-word" key={i}>
          {word.word}
        </span>
      ))}
    </span>
  )
}
