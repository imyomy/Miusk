import { createRef } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { Lyrics } from '@miusk/lyrics/render'
import { buildLyricsTimeline } from '@miusk/lyrics/timeline'

const lines = buildLyricsTimeline(
  [
    {
      timeMs: 0,
      endTimeMs: 4000,
      text: 'Hello world',
      words: [
        { startTimeMs: 0, endTimeMs: 2000, text: 'Hello' },
        { startTimeMs: 2000, endTimeMs: 4000, text: ' world' },
      ],
    },
    {
      timeMs: 5000,
      endTimeMs: 9000,
      text: 'مرحبا بكم',
      words: [
        { startTimeMs: 5000, endTimeMs: 7000, text: 'مرحبا' },
        { startTimeMs: 7000, endTimeMs: 9000, text: ' بكم' },
      ],
    },
  ],
  12000,
)

const audioRef = createRef()
const root = createRoot(document.body.appendChild(document.createElement('main')))
flushSync(() => {
  root.render(
    <>
      <Lyrics lines={lines} audio={audioRef} />
      <audio ref={audioRef} />
    </>,
  )
})

function check(condition, message) {
  if (!condition) throw new Error(message)
}

function seek(ms) {
  flushSync(() => {
    audioRef.current.currentTime = ms / 1000
    audioRef.current.dispatchEvent(new Event('seeked'))
  })
}

function horizontalSizePx(bgSize, width) {
  const expr = bgSize.replace(/\s+100%$/, '').trim()
  const calc = expr.match(/^calc\(([\d.]+)%\s*\+\s*([\d.]+)px\)$/)
  if (calc) return (parseFloat(calc[1]) / 100) * width + parseFloat(calc[2])
  if (expr.endsWith('%')) return (parseFloat(expr) / 100) * width
  const px = expr.match(/^([\d.]+)px$/)
  if (px) return parseFloat(px[1])
  throw new Error(`unexpected background-size: ${bgSize}`)
}

function fadePx(style) {
  const match = style.backgroundImage.match(/calc\(100% - ([\d.]+)(px|em)\)/)
  check(match, `missing gradient fade: ${style.backgroundImage}`)
  const value = parseFloat(match[1])
  if (match[2] === 'px') return value
  return value * parseFloat(style.fontSize)
}

function colorAlpha(color) {
  if (color === 'transparent') return 0
  const values = color.match(/^rgba?\(([^)]*)\)$/)?.[1].split(',').map(Number)
  check(values && values.length >= 3, `unexpected color: ${color}`)
  return values.length === 4 ? values[3] : 1
}

function assertGradient(style, direction, label) {
  const match = style.backgroundImage.match(/^linear-gradient\(([^,]+),(.*)\)$/)
  check(match, `${label}: missing linear-gradient: ${style.backgroundImage}`)
  check(match[1].trim() === direction, `${label}: gradient runs ${match[1].trim()}`)
  const stops = Array.from(
    match[2].matchAll(/(rgba?\([^)]*\)|transparent)\s+([^,]+?)(?=,|$)/g),
  )
  check(stops.length >= 2, `${label}: gradient has too few color stops`)
  check(colorAlpha(stops[0][1]) > 0.5, `${label}: gradient starts transparent`)
  check(colorAlpha(stops.at(-1)[1]) === 0, `${label}: gradient fade ends opaque`)
}

function assertReveal({ label, direction, position, midMs, completeMs, textDirection }) {
  seek(midMs)
  const midRow = document.querySelector('.miusk-lc-row[aria-current]')
  const text = midRow?.querySelector('.miusk-lc-text')
  check(text, `${label}: missing active lyric text`)
  check(getComputedStyle(text).direction === textDirection, `${label}: wrong text direction`)
  check(midRow, `${label}: lost active row`)
  const midWord = midRow.querySelector('.miusk-lc-word')
  check(midWord, `${label}: word highlight was not applied`)
  const midStyle = getComputedStyle(midWord)
  check(midStyle.backgroundImage.includes('linear-gradient'), `${label}: missing gradient`)
  check(midStyle.backgroundClip === 'text', `${label}: missing background-clip: text`)
  check(midStyle.webkitTextFillColor === 'rgba(0, 0, 0, 0)', `${label}: text fill not transparent`)
  assertGradient(midStyle, direction, label)
  check(midStyle.backgroundPositionX === position, `${label}: background anchored at ${midStyle.backgroundPositionX}`)
  check(midWord.getAnimations().length === 1, `${label}: word animation was not applied`)

  const width = midWord.getBoundingClientRect().width
  const fade = fadePx(midStyle)
  check(fade > 0, `${label}: gradient fade is empty`)
  const midSize = horizontalSizePx(midStyle.backgroundSize, width)
  const expectedMid = (width + fade) / 2
  check(
    Math.abs(midSize - expectedMid) <= 0.75,
    `${label}: highlight at midpoint was ${midSize.toFixed(2)}px, expected ${expectedMid.toFixed(2)}px`,
  )

  seek(completeMs)
  const completedRow = document.querySelector('.miusk-lc-row[aria-current]')
  const completedWord = completedRow?.querySelector('.miusk-lc-word')
  check(completedWord, `${label}: word disappeared after completion`)
  const completedStyle = getComputedStyle(completedWord)
  const completedWidth = completedWord.getBoundingClientRect().width
  const completedFade = fadePx(completedStyle)
  assertGradient(completedStyle, direction, `${label} completion`)
  check(completedStyle.backgroundPositionX === position, `${label}: position changed on completion`)
  const completedSize = horizontalSizePx(completedStyle.backgroundSize, completedWidth)
  check(
    Math.abs(completedSize - (completedWidth + completedFade)) <= 0.75,
    `${label}: overrun ${(completedSize - completedWidth).toFixed(2)}px does not match fade ${completedFade.toFixed(2)}px`,
  )
}

function run() {
  try {
    assertReveal({
      label: 'LTR',
      direction: 'to right',
      position: '0%',
      midMs: 1000,
      completeMs: 2000,
      textDirection: 'ltr',
    })
    assertReveal({
      label: 'RTL',
      direction: 'to left',
      position: '100%',
      midMs: 6000,
      completeMs: 7000,
      textDirection: 'rtl',
    })
    document.body.dataset.result = 'passed'
  } catch (error) {
    document.body.dataset.result = error instanceof Error ? error.message : String(error)
  }
}

setTimeout(run, 100)
