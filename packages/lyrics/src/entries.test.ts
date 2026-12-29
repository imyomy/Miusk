import { describe, expect, test } from 'bun:test'
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const packageDir = fileURLToPath(new URL('..', import.meta.url))
const srcDir = join(packageDir, 'src')

function isolatedPackage() {
  const root = mkdtempSync(join(tmpdir(), 'miusk-lyrics-'))
  const pkgDir = join(root, 'node_modules', '@miusk', 'lyrics')
  mkdirSync(pkgDir, { recursive: true })
  cpSync(srcDir, join(pkgDir, 'src'), {
    recursive: true,
    filter: (path) => !/\.test\.[cm]?[jt]sx?$/.test(path),
  })
  cpSync(join(packageDir, 'package.json'), join(pkgDir, 'package.json'))
  return {
    root,
    cleanup: () => rmSync(root, { recursive: true, force: true }),
  }
}

function forbidParser() {
  let loaded = false
  return {
    get loaded() {
      return loaded
    },
    plugin: {
      name: 'forbid-parser',
      setup(build: { onLoad: (...args: any[]) => void }) {
        build.onLoad({ filter: /[/\\]lrc\.ts$/ }, () => {
          loaded = true
          throw new Error('entry loaded parser source')
        })
      },
    },
  }
}

async function buildEntry(
  root: string,
  name: string,
  source: string,
  options: Parameters<typeof Bun.build>[0] = {},
) {
  const entry = join(root, name)
  writeFileSync(entry, source)
  const result = await Bun.build({
    entrypoints: [entry],
    outdir: join(root, `out-${name.replace(/\W/g, '')}`),
    ...options,
  })
  if (!result.success) {
    throw new Error(result.logs.map((log) => log.message).join('\n'))
  }
  expect(result.outputs.length).toBeGreaterThan(0)
}

describe('independent entries', () => {
  test('parse entry builds without React, even indirectly', async () => {
    const parse = await import('@miusk/lyrics/parse')
    expect(typeof parse.parseLyrics).toBe('function')

    const isolated = isolatedPackage()
    try {
      // The copy has no node_modules, so React is genuinely unavailable.
      expect(() => Bun.resolveSync('react', isolated.root)).toThrow()
      await buildEntry(
        isolated.root,
        'entry-parse.ts',
        [
          "import { parseLyrics } from '@miusk/lyrics/parse'",
          'export { parseLyrics }',
        ].join('\n'),
      )
    } finally {
      isolated.cleanup()
    }
  })

  test('timeline entry builds without React or the parser, even indirectly', async () => {
    const timeline = await import('@miusk/lyrics/timeline')
    expect(typeof timeline.buildLyricsTimeline).toBe('function')
    expect(typeof timeline.findActiveLyricIndex).toBe('function')

    const isolated = isolatedPackage()
    try {
      expect(() => Bun.resolveSync('react', isolated.root)).toThrow()
      const parser = forbidParser()
      await buildEntry(
        isolated.root,
        'entry-timeline.ts',
        [
          "import { buildLyricsTimeline, findActiveLyricIndex } from '@miusk/lyrics/timeline'",
          'export { buildLyricsTimeline, findActiveLyricIndex }',
        ].join('\n'),
        { plugins: [parser.plugin] },
      )
      expect(parser.loaded).toBe(false)
    } finally {
      isolated.cleanup()
    }
  })

  test('render entry exposes Lyrics without loading the parser', async () => {
    const render = await import('@miusk/lyrics/render')
    expect(render.Lyrics).toBeDefined()

    const isolated = isolatedPackage()
    try {
      const parser = forbidParser()
      await buildEntry(
        isolated.root,
        'entry-render.tsx',
        [
          "import { Lyrics } from '@miusk/lyrics/render'",
          'globalThis.Lyrics = Lyrics',
        ].join('\n'),
        {
          external: ['react', 'react/jsx-runtime', 'react/jsx-dev-runtime'],
          plugins: [parser.plugin],
        },
      )
      expect(parser.loaded).toBe(false)
    } finally {
      isolated.cleanup()
    }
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
