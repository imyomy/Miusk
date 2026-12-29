import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'

const source = (name: string) =>
  readFileSync(new URL(name, import.meta.url), 'utf8')

describe('independent entries', () => {
  test('parse and timeline entries are importable without React', async () => {
    const parse = await import('@miusk/lyrics/parse')
    const timeline = await import('@miusk/lyrics/timeline')

    expect(typeof parse.parseLyrics).toBe('function')
    expect(typeof timeline.buildLyricsTimeline).toBe('function')
    expect(typeof timeline.findActiveLyricIndex).toBe('function')

    for (const file of ['lrc.ts', 'model.ts', 'lyrics-timeline.ts']) {
      expect(source(`./${file}`)).not.toMatch(/from\s+['"]react['"]/)
    }
  })

  test('render entry exposes Lyrics without pulling in the parser', async () => {
    const render = await import('@miusk/lyrics/render')
    expect(render.Lyrics).toBeDefined()

    for (const file of ['synced-lyrics.tsx', 'lyric-row.tsx', 'lyrics-timeline.ts']) {
      expect(source(`./${file}`)).not.toMatch(/from\s+['"]\.\/lrc['"]/)
    }
    expect(source('./synced-lyrics.tsx')).not.toMatch(/parseLyrics/)
  })

  test('timeline normalizes format-independent source data without a parser', async () => {
    const { buildLyricsTimeline, linePosition } = await import(
      '@miusk/lyrics/timeline'
    )

    // Shape as a future format (e.g. JSON word-synced) could provide it.
    const lines = buildLyricsTimeline(
      [
        {
          timeMs: 1000,
          text: 'Hello world',
          words: [
            { startTimeMs: 1000, endTimeMs: 1500, text: 'Hello ' },
            { startTimeMs: 1500, endTimeMs: 2000, text: 'world' },
          ],
          translation: '你好世界',
        },
        { timeMs: 3000, endTimeMs: 4000, text: 'Bye' },
      ],
      6000,
    )

    expect(lines[0]).toMatchObject({
      timeMs: 1000,
      endTimeMs: 2000,
      isWordSynced: true,
      translation: '你好世界',
      words: [
        { timeMs: 1000, endTimeMs: 1500, word: 'Hello ' },
        { timeMs: 1500, endTimeMs: 2000, word: 'world' },
      ],
    })
    expect(lines[1]).toMatchObject({
      timeMs: 3000,
      endTimeMs: 4000,
      isWordSynced: false,
      words: [{ timeMs: 3000, endTimeMs: 4000, word: 'Bye' }],
    })
    expect(linePosition(lines, 1600)).toEqual({ index: 0, pastCount: 0 })
  })

  test('parser output connects to the timeline entry unchanged', async () => {
    const { parseLyrics } = await import('@miusk/lyrics/parse')
    const { buildLyricsTimeline } = await import('@miusk/lyrics/timeline')

    const parsed = parseLyrics('[00:01]First\n[00:03]Second')
    expect(parsed.isSynced).toBe(true)
    expect(buildLyricsTimeline(parsed.lines, 5000).map((line) => line.endTimeMs))
      .toEqual([3000, 5000])
  })
})
