import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { WORD_REVEAL_FEATHER, wordRevealKeyframes } from './playback-clock'

const css = readFileSync(new URL('./style.css', import.meta.url), 'utf8')

describe('word reveal feather', () => {
  test('overruns the highlight by one feather so the word still completes', () => {
    const [start, end] = wordRevealKeyframes()
    expect(start).toEqual({ backgroundSize: '0% 100%' })
    expect(end).toEqual({
      backgroundSize: `calc(100% + ${WORD_REVEAL_FEATHER}) 100%`,
    })
  })

  test('agree with the CSS gradient fade for LTR and RTL', () => {
    expect(css).toContain(
      `currentColor calc(100% - ${WORD_REVEAL_FEATHER})`,
    )
    const rtlBlock = css.match(/\.miusk-lc-text:dir\(rtl\) \.miusk-lc-word \{([^}]*)\}/)?.[1]
    expect(rtlBlock).toContain('to left')
    expect(rtlBlock).toContain('background-position: right center')
  })
})
