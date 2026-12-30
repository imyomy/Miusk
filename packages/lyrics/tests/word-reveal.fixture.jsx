import { createRef } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { Lyrics } from '@miusk/lyrics/render'
import { parseLyrics } from '@miusk/lyrics/parse'
import { buildLyricsTimeline } from '@miusk/lyrics/timeline'

window.matchMedia = (query) => ({
  matches: query.includes('prefers-reduced-motion'),
  media: query,
  onchange: null,
  addEventListener() {},
  removeEventListener() {},
  addListener() {},
  removeListener() {},
  dispatchEvent() {
    return false
  },
})

const multiLrc = [
  '[00:10.00][v:1][M]Lead line[00:13.00]',
  '[00:10.00][v:1][M]主唱译文',
  '[00:10.00][v:2][F]Answer line[00:16.00]',
  '[00:10.00][v:2][F]女声译文',
  '[00:10.00][bg]Echo line[00:12.00]',
  '[00:10.00][bg]回声',
  '[00:20.00][v:1][M] <00:20.00>Lead <00:21.00>words<00:22.00>',
  '[00:20.00][v:1][M]逐字译文',
  '[00:20.00][v:2][F] <00:20.00>Second <00:23.00>voice<00:27.00>',
  '[00:20.00][v:2][F]第二译文',
  '[00:40.00][M]Male duet[00:42.00]',
  '[00:40.00][F]Female duet[00:42.00]',
  '[00:43.00][D]Everyone chorus[00:45.00]',
  '[00:46.00][v:1][bg]Background line[00:48.00]',
].join('\n')

const baseLines = [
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
]

const parsedMulti = parseLyrics(multiLrc, true)
const lines = buildLyricsTimeline(
  [...baseLines, ...parsedMulti.lines],
  60000,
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

function rowByText(text) {
  const row = Array.from(document.querySelectorAll('.miusk-lc-row')).find(
    (item) => item.querySelector('.miusk-lc-text')?.textContent === text,
  )
  check(row, `missing row for ${text}`)
  return row
}

function activeRows() {
  return Array.from(document.querySelectorAll('.miusk-lc-row[aria-current]'))
}

function wordProgress(word) {
  const style = getComputedStyle(word)
  const width = word.getBoundingClientRect().width
  const fade = fadePx(style)
  const size = horizontalSizePx(style.backgroundSize, width)
  return size / (width + fade)
}

function assertMultiVoice() {
  const lead = rowByText('Lead line')
  const answer = rowByText('Answer line')
  const echo = rowByText('Echo line')
  const leadTranslation = lead.querySelector('.miusk-lc-translation')?.textContent
  const answerTranslation = answer.querySelector('.miusk-lc-translation')?.textContent
  const echoTranslation = echo.querySelector('.miusk-lc-translation')?.textContent
  check(leadTranslation === '主唱译文', `lead translation: ${leadTranslation}`)
  check(answerTranslation === '女声译文', `answer translation: ${answerTranslation}`)
  check(echoTranslation === '回声', `echo translation: ${echoTranslation}`)

  seek(11000)
  check(activeRows().length === 3, `expected 3 simultaneous active rows, got ${activeRows().length}`)
  check(lead.hasAttribute('aria-current'), 'lead was not active')
  check(answer.hasAttribute('aria-current'), 'answer was not active')
  check(echo.hasAttribute('aria-current'), 'background echo was not active')

  const leadStyle = getComputedStyle(lead)
  const answerStyle = getComputedStyle(answer)
  const echoStyle = getComputedStyle(echo)
  check(leadStyle.textAlign === 'left', `male duet align: ${leadStyle.textAlign}`)
  check(answerStyle.textAlign === 'right', `female duet align: ${answerStyle.textAlign}`)
  check(echo.hasAttribute('data-background'), 'background marker missing')
  check(
    parseFloat(echoStyle.paddingLeft) > parseFloat(leadStyle.paddingLeft),
    `background indent: ${echoStyle.paddingLeft} vs ${leadStyle.paddingLeft}`,
  )
  check(
    parseFloat(echoStyle.fontSize) < parseFloat(leadStyle.fontSize),
    `background font size: ${echoStyle.fontSize} vs ${leadStyle.fontSize}`,
  )
  check(
    Math.abs(parseFloat(echoStyle.opacity) - 0.78) < 0.03,
    `active background opacity: ${echoStyle.opacity}`,
  )

  const viewport = document.querySelector('.miusk-lc')
  check(viewport, 'missing lyrics viewport')
  const expectedTop = lead.offsetTop - viewport.clientHeight * 0.3
  check(
    Math.abs(viewport.scrollTop - expectedTop) <= 2,
    `scroll anchor followed ${viewport.scrollTop}, expected main at ${expectedTop}`,
  )

  seek(12500)
  check(!echo.hasAttribute('aria-current'), 'background should have ended')
  check(echo.hasAttribute('data-past'), 'ended background should be past')
  check(lead.hasAttribute('aria-current') && answer.hasAttribute('aria-current'), 'lead/answer should remain active')

  seek(13500)
  check(!lead.hasAttribute('aria-current'), 'short lead should have ended')
  check(lead.hasAttribute('data-past'), 'ended lead should be past')
  check(answer.hasAttribute('aria-current'), 'long answer should remain active')
  check(activeRows().length === 1, `expected only answer active, got ${activeRows().length}`)

  seek(11000)
  check(activeRows().length === 3, 'seek back should restore all simultaneous rows')
  check(!lead.hasAttribute('data-past'), 'seek back should clear past state')

  // Independent word progress on two simultaneous active rows.
  seek(21200)
  const wordLead = rowByText('Lead words')
  const wordAnswer = rowByText('Second voice')
  check(wordLead.hasAttribute('aria-current') && wordAnswer.hasAttribute('aria-current'), 'word rows not simultaneously active')
  const leadWords = Array.from(wordLead.querySelectorAll('.miusk-lc-word'))
  const answerWords = Array.from(wordAnswer.querySelectorAll('.miusk-lc-word'))
  check(leadWords.length === 2 && answerWords.length === 2, 'missing independent word spans')
  const leadProgress = wordProgress(leadWords[1])
  const answerProgress = wordProgress(answerWords[0])
  check(
    Math.abs(leadProgress - 0.2) < 0.06,
    `lead word progress ${leadProgress.toFixed(3)}`,
  )
  check(
    Math.abs(answerProgress - 0.4) < 0.06,
    `answer word progress ${answerProgress.toFixed(3)}`,
  )
  check(
    leadWords[1].getAnimations().length === 1 && answerWords[0].getAnimations().length === 1,
    'active word rows did not run independent animations',
  )

  audioRef.current.playbackRate = 2
  audioRef.current.dispatchEvent(new Event('ratechange'))
  check(
    leadWords[1].getAnimations()[0].playbackRate === 2 &&
      answerWords[0].getAnimations()[0].playbackRate === 2,
    'simultaneous word animations did not follow playback rate',
  )
  audioRef.current.playbackRate = 1
  audioRef.current.dispatchEvent(new Event('ratechange'))

  seek(23500)
  check(!wordLead.hasAttribute('aria-current') && wordLead.hasAttribute('data-past'), 'short word line did not end')
  check(wordAnswer.hasAttribute('aria-current'), 'long word line should continue')
  seek(21200)
  check(wordLead.hasAttribute('aria-current') && wordAnswer.hasAttribute('aria-current'), 'seek back did not restore word rows')

  // Interlude placeholder from the gap between 27s and 40s.
  seek(35000)
  check(
    document.querySelector('.miusk-lc-break[data-active]') !== null,
    'instrumental break was not active in the gap',
  )
  check(activeRows().length === 0, 'no lyric row should be active in the gap')
  const dots = document.querySelectorAll('.miusk-lc-break[data-active] .miusk-lc-word')
  check(dots.length === 3, 'missing interlude cues')
  const colors = Array.from(dots, dot => Number(getComputedStyle(dot).opacity))
  check(colors[0] === 1 && colors[1] > colors[2] && colors[2] < 1, 'wrong interlude progress')

  // Duet alignment and chorus centering.
  seek(41000)
  const male = rowByText('Male duet')
  const female = rowByText('Female duet')
  check(male.hasAttribute('aria-current') && female.hasAttribute('aria-current'), 'duet rows should overlap')
  check(getComputedStyle(male).textAlign === 'left', `male align: ${getComputedStyle(male).textAlign}`)
  check(getComputedStyle(female).textAlign === 'right', `female align: ${getComputedStyle(female).textAlign}`)

  seek(44000)
  const chorus = rowByText('Everyone chorus')
  check(chorus.hasAttribute('aria-current'), 'chorus row not active')
  check(getComputedStyle(chorus).textAlign === 'center', `chorus align: ${getComputedStyle(chorus).textAlign}`)

  seek(47000)
  const background = rowByText('Background line')
  check(background.hasAttribute('aria-current'), 'background line not active')
  check(background.hasAttribute('data-background'), 'background attribute missing')
  check(
    parseFloat(getComputedStyle(background).opacity) < 1,
    'active background should stay visually secondary',
  )
}

function assertFollowing() {
  const viewport = document.querySelector('.miusk-lc')
  const lead = rowByText('Lead line')
  const answer = rowByText('Answer line')
  const aligned = () =>
    Math.abs(lead.offsetTop - viewport.scrollTop - viewport.clientHeight * 0.3) <= 1
  seek(11000)
  const scrollTo = viewport.scrollTo.bind(viewport)
  let followCalls = 0
  viewport.scrollTo = options => {
    followCalls++
    scrollTo(options)
  }
  seek(12500)
  const harmonyScrolls = followCalls

  viewport.dispatchEvent(new WheelEvent('wheel'))
  viewport.scrollTop = 0
  seek(11000)
  check(viewport.scrollTop === 0, 'manual browsing lost its position')
  check(getComputedStyle(rowByText('Hello world')).filter === 'none', 'browsing blurred past lyrics')
  answer.click()
  seek(10000)
  check(!viewport.hasAttribute('data-browsing') && aligned(), 'duet seek failed to restore the lead anchor')
  viewport.scrollTo = scrollTo
  check(harmonyScrolls === 0, 'an ending harmony restarted the lead scroll')
}

function assertReadableFallback() {
  const animate = Element.prototype.animate
  try {
    Element.prototype.animate = undefined
    seek(1000)
    const word = rowByText('Hello world').querySelector('.miusk-lc-word')
    check(getComputedStyle(word).webkitTextFillColor !== 'rgba(0, 0, 0, 0)', 'invisible fallback words')
  } finally {
    Element.prototype.animate = animate
  }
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
    assertMultiVoice()
    assertFollowing()
    assertReadableFallback()
    document.body.dataset.result = 'passed'
  } catch (error) {
    document.body.dataset.result = error instanceof Error ? error.message : String(error)
  }
}

setTimeout(run, 100)
