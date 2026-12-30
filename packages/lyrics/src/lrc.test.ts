import { describe, expect, test } from 'bun:test'
import { parseLyrics } from './lrc'

describe('parseLyrics', () => {
  test('parses mm:ss.xx and mm:ss.xxx timestamps and sorts chronologically', () => {
    const raw = [
      '[ti:Demo Song]',
      '[ar:Demo Artist]',
      '[al:Demo Album]',
      '[00:12.50]Second line',
      '[00:05.125]First line',
      '[00:20]Third line',
    ].join('\n')

    const result = parseLyrics(raw, true)
    expect(result.isSynced).toBe(true)
    expect(result.lines).toEqual([
      { timeMs: 5125, text: 'First line' },
      { timeMs: 12500, text: 'Second line' },
      { timeMs: 20000, text: 'Third line' },
    ])
    expect(result.plainText).toBe('Second line\nFirst line\nThird line')
  })

  test('expands multiple timestamps on a single line', () => {
    const raw = '[00:10.00][00:40.25]Chorus line'
    const result = parseLyrics(raw, true)
    expect(result.isSynced).toBe(true)
    expect(result.lines).toEqual([
      { timeMs: 10000, text: 'Chorus line' },
      { timeMs: 40250, text: 'Chorus line' },
    ])
    expect(result.plainText).toBe('Chorus line')
  })

  test('applies offset tag and clamps at zero', () => {
    const raw = ['[offset:500]', '[00:00.20]Intro', '[00:03.00]Verse'].join('\n')
    const result = parseLyrics(raw, true)
    expect(result.isSynced).toBe(true)
    expect(result.offsetMs).toBe(500)
    expect(result.lines).toEqual([
      { timeMs: 0, text: 'Intro' },
      { timeMs: 2500, text: 'Verse' },
    ])
  })

  test('filters metadata lines and falls back to plain text when unsynced', () => {
    const raw = [
      '[ti:Plain Title]',
      '[by:Author]',
      '[00:01.00]Line one',
      '[00:05.00]Line two',
    ].join('\n')

    const result = parseLyrics(raw, false)
    expect(result.isSynced).toBe(false)
    expect(result.lines).toEqual([])
    expect(result.plainText).toBe('Line one\nLine two')
  })

  test('falls back to plain text when no valid timestamps exist', () => {
    const raw = ['First verse', '', 'Second verse'].join('\n')
    const result = parseLyrics(raw, true)
    expect(result.isSynced).toBe(false)
    expect(result.lines).toEqual([])
    expect(result.plainText).toBe('First verse\n\nSecond verse')
  })

  test('ignores blank lyric lines with timestamps and invalid seconds >= 60', () => {
    const raw = [
      '[00:05.00]   ',
      '[00:75.00]Invalid timestamp',
      '[00:10.00]Valid line',
    ].join('\n')

    const result = parseLyrics(raw, true)
    expect(result.isSynced).toBe(true)
    expect(result.lines).toEqual([{ timeMs: 10000, text: 'Valid line' }])
  })

  test('filters whitelisted LRC metadata tags case-insensitively while preserving section headers', () => {
    const raw = [
      '[TI:Song Title]',
      '[au:Composer]',
      '[lr:Lyricist]',
      '[length:03:20]',
      '[re:Editor]',
      '[tool:ToolName]',
      '[ve:1.0]',
      '[id:abc123]',
      '[la:zh]',
      '[Intro: Spoken]',
      'Opening line',
      '[Chorus: Artist]',
      'Sing along',
    ].join('\n')

    const result = parseLyrics(raw, false)
    expect(result.isSynced).toBe(false)
    expect(result.isWordSynced).toBe(false)
    expect(result.plainText).toBe(
      '[Intro: Spoken]\nOpening line\n[Chorus: Artist]\nSing along',
    )
  })

  test('parses angle-bracket eLRC word timestamps with CJK, English spaces, and trailing end timestamp', () => {
    const raw = [
      '\uFEFF[00:08.353] <00:08.353>Good <00:08.641>day <00:10.178>good <00:10.399>vibe<00:10.965>',
      '[00:08.353]美好的日子 愉悦的氛围',
      '[00:12.476] <00:12.476>い<00:12.636>ち<00:12.797> <00:12.958>に<00:13.176> <00:13.395>셋 <00:13.798>넷<00:14.249>',
    ].join('\n')

    const result = parseLyrics(raw, true)
    expect(result.isSynced).toBe(true)
    expect(result.isWordSynced).toBe(true)
    expect(result.lines).toHaveLength(2)

    expect(result.lines[0]).toEqual({
      timeMs: 8353,
      endTimeMs: 10965,
      text: 'Good day good vibe',
      translation: '美好的日子 愉悦的氛围',
      words: [
        { startTimeMs: 8353, endTimeMs: 8641, text: 'Good ' },
        { startTimeMs: 8641, endTimeMs: 10178, text: 'day ' },
        { startTimeMs: 10178, endTimeMs: 10399, text: 'good ' },
        { startTimeMs: 10399, endTimeMs: 10965, text: 'vibe' },
      ],
    })

    expect(result.lines[1].text).toBe('いち に 셋 넷')
    expect(result.lines[1].words).toEqual([
      { startTimeMs: 12476, endTimeMs: 12636, text: 'い' },
      { startTimeMs: 12636, endTimeMs: 12797, text: 'ち' },
      { startTimeMs: 12797, endTimeMs: 12958, text: ' ' },
      { startTimeMs: 12958, endTimeMs: 13176, text: 'に' },
      { startTimeMs: 13176, endTimeMs: 13395, text: ' ' },
      { startTimeMs: 13395, endTimeMs: 13798, text: '셋 ' },
      { startTimeMs: 13798, endTimeMs: 14249, text: '넷' },
    ])

    expect(result.plainText).toBe(
      'Good day good vibe\n美好的日子 愉悦的氛围\nいち に 셋 넷',
    )
  })

  test('selects eLRC line as primary and deduplicates repeated translations at the same timestamp', () => {
    const raw = [
      '[00:00.859]已经变成幽灵的我',
      '[00:00.859]已经变成幽灵的我',
      '[00:00.859] <00:00.859>幽<00:01.214>霊<00:01.469>に<00:01.774>な<00:01.926>っ<00:02.179>た<00:02.331>僕<00:02.685>は<00:03.247>',
      '[00:00.859]已经变成幽灵的我',
    ].join('\n')

    const result = parseLyrics(raw, true)
    expect(result.isWordSynced).toBe(true)
    expect(result.lines).toHaveLength(1)
    expect(result.lines[0].text).toBe('幽霊になった僕は')
    expect(result.lines[0].translation).toBe('已经变成幽灵的我')
    expect(result.lines[0].words).toHaveLength(8)
    expect(result.lines[0].endTimeMs).toBe(3247)
  })

  test('parses bracket-style word-level LRC with consecutive mid-line timestamps and trailing-end translations', () => {
    const raw = [
      '[tool:LDDC v0.9.2 https://github.com/chenmozhijin/LDDC]',
      '[00:12.520]ね[00:12.544]ぇ[00:13.096] [00:13.096]こ[00:13.307]の[00:13.521]',
      '[00:12.520]呐 如果黑夜就这样降临[00:17.349]',
      '[00:17.349]僕[00:17.896]ら[00:19.219][00:19.220]ん[00:19.338]',
      '[00:17.349]我们会怎样呢[00:23.751]',
    ].join('\n')

    const result = parseLyrics(raw, true)
    expect(result.isSynced).toBe(true)
    expect(result.isWordSynced).toBe(true)
    expect(result.lines).toHaveLength(2)

    expect(result.lines[0]).toEqual({
      timeMs: 12520,
      endTimeMs: 13521,
      text: 'ねぇ この',
      translation: '呐 如果黑夜就这样降临',
      words: [
        { startTimeMs: 12520, endTimeMs: 12544, text: 'ね' },
        { startTimeMs: 12544, endTimeMs: 13096, text: 'ぇ' },
        { startTimeMs: 13096, endTimeMs: 13096, text: ' ' },
        { startTimeMs: 13096, endTimeMs: 13307, text: 'こ' },
        { startTimeMs: 13307, endTimeMs: 13521, text: 'の' },
      ],
    })

    expect(result.lines[1]).toEqual({
      timeMs: 17349,
      endTimeMs: 19338,
      text: '僕らん',
      translation: '我们会怎样呢',
      words: [
        { startTimeMs: 17349, endTimeMs: 17896, text: '僕' },
        { startTimeMs: 17896, endTimeMs: 19219, text: 'ら' },
        { startTimeMs: 19220, endTimeMs: 19338, text: 'ん' },
      ],
    })
  })

  test('parses line-level LRC with trailing end timestamp without duplicating lines', () => {
    const raw = [
      '[00:01.900]あなたの両腕を切り落として[00:13.540]',
      '[00:01.900]若将你的双臂砍下[00:13.540]',
      '[00:13.540]次の行[00:24.540]',
    ].join('\n')

    const result = parseLyrics(raw, true)
    expect(result.isSynced).toBe(true)
    expect(result.isWordSynced).toBe(false)
    expect(result.lines).toEqual([
      {
        timeMs: 1900,
        endTimeMs: 13540,
        text: 'あなたの両腕を切り落として',
        translation: '若将你的双臂砍下',
      },
      {
        timeMs: 13540,
        endTimeMs: 24540,
        text: '次の行',
      },
    ])
  })

  test('merges co-timed bilingual and trilingual standard LRC lines without merging offset-clamped distinct timestamps', () => {
    const raw = [
      '[offset:500]',
      '[00:00.10]Clamped A',
      '[00:00.30]Clamped B',
      '[00:10.00]元の歌詞',
      '[00:10.00]中文翻译',
      '[00:10.00]moto no kashi',
    ].join('\n')

    const result = parseLyrics(raw, true)
    expect(result.isSynced).toBe(true)
    expect(result.isWordSynced).toBe(false)
    expect(result.lines).toEqual([
      { timeMs: 0, text: 'Clamped A' },
      { timeMs: 0, text: 'Clamped B' },
      {
        timeMs: 9500,
        text: '元の歌詞',
        translation: '中文翻译',
        romanization: 'moto no kashi',
      },
    ])
  })

  test('applies offset and multi-timestamp shifting to eLRC word timestamps and handles prefix text or missing end tags', () => {
    const raw = [
      '[offset:200]',
      '[00:01.00][00:05.00]Hello <00:01.40>world',
      '<00:08.00>Bare <00:08.50>line<00:09.20>',
    ].join('\n')

    const result = parseLyrics(raw, true)
    expect(result.isSynced).toBe(true)
    expect(result.isWordSynced).toBe(true)
    expect(result.lines).toEqual([
      {
        timeMs: 800,
        text: 'Hello world',
        words: [
          { startTimeMs: 800, endTimeMs: 1200, text: 'Hello ' },
          { startTimeMs: 1200, text: 'world' },
        ],
      },
      {
        timeMs: 4800,
        text: 'Hello world',
        words: [
          { startTimeMs: 4800, endTimeMs: 5200, text: 'Hello ' },
          { startTimeMs: 5200, text: 'world' },
        ],
      },
      {
        timeMs: 7800,
        endTimeMs: 9000,
        text: 'Bare line',
        words: [
          { startTimeMs: 7800, endTimeMs: 8300, text: 'Bare ' },
          { startTimeMs: 8300, endTimeMs: 9000, text: 'line' },
        ],
      },
    ])
  })

  test('strips inline eLRC timestamps when falling back to plain text', () => {
    const raw =
      '[00:03.062] <00:03.062>Gotta <00:03.206>make <00:03.444>a <00:03.693>change<00:04.278>'
    const result = parseLyrics(raw, false)
    expect(result.isSynced).toBe(false)
    expect(result.isWordSynced).toBe(false)
    expect(result.plainText).toBe('Gotta make a change')
  })
})

test('timed blanks clear open lines before offset and never replace real text', () => {
  const parsed = parseLyrics([
    '[offset:500]',
    '[00:05][00:06]',
    '[00:01]',
    '[00:01]First',
    '[00:01]译文',
    '[00:08]Second[00:10]',
    '[00:09]',
  ].join('\n'))
  expect(parsed.lines).toEqual([
    { timeMs: 500, text: 'First', translation: '译文', endTimeMs: 4500 },
    { timeMs: 7500, text: 'Second', endTimeMs: 9500 },
  ])
  expect(parsed.plainText).toBe('First\n译文\nSecond')
  expect(parseLyrics('[00:10]\n[00:20]').isSynced).toBe(false)
})

test('recognizes a single timed word and ignores blanks before its onset', () => {
  const parsed = parseLyrics('[00:01]<00:03>Yeah\n[00:02]\n[00:04]')
  expect(parsed.isWordSynced).toBe(true)
  expect(parsed.lines[0].endTimeMs).toBe(4000)
})

test('uses a trailing bracket as the end of an angle-timed phrase', () => {
  const parsed = parseLyrics('[00:01]<00:01>one<00:02> two[00:03]')
  expect(parsed.plainText).toBe('one two')
  expect(parsed.lines[0]).toEqual({
    timeMs: 1000,
    endTimeMs: 3000,
    text: 'one two',
    words: [
      { startTimeMs: 1000, endTimeMs: 2000, text: 'one' },
      { startTimeMs: 2000, endTimeMs: 3000, text: ' two' },
    ],
  })
})

test('applies voice markers and timed blanks to lines starting with an angle timestamp', () => {
  const parsed = parseLyrics('<00:01>[M]one\n<00:02>[F]two\n<00:03>[M]\n<00:05>[F]')
  expect(parsed.plainText).toBe('one\ntwo')
  expect(parsed.lines).toMatchObject([
    { timeMs: 1000, endTimeMs: 3000, text: 'one', role: 'M' },
    { timeMs: 2000, endTimeMs: 5000, text: 'two', role: 'F' },
  ])
})

describe('multi-voice markers', () => {
  test('parses composable voice, background and duet role markers', () => {
    const raw = [
      '[00:01][v:1][M]Male line',
      '[00:01][v:1][M]男声翻译',
      '[00:02][v:2][F][bg]Female echo',
      '[00:02][v:2][F][bg]女声翻译',
      '[00:03][M]Short duet',
      '[00:03][F]Duet echo',
      '[00:04][D]Everyone',
      '[00:05][M:男1]Named male',
      '[00:06][F:女1]Named female',
    ].join('\n')

    const result = parseLyrics(raw, true)
    expect(result.isSynced).toBe(true)
    expect(result.lines).toEqual([
      {
        timeMs: 1000,
        text: 'Male line',
        translation: '男声翻译',
        voice: '1',
        role: 'M',
      },
      {
        timeMs: 2000,
        text: 'Female echo',
        translation: '女声翻译',
        voice: '2',
        background: true,
        role: 'F',
      },
      { timeMs: 3000, text: 'Short duet', voice: 'M', role: 'M' },
      { timeMs: 3000, text: 'Duet echo', voice: 'F', role: 'F' },
      { timeMs: 4000, text: 'Everyone', voice: 'D', role: 'D' },
      { timeMs: 5000, text: 'Named male', voice: '男1', role: 'M' },
      { timeMs: 6000, text: 'Named female', voice: '女1', role: 'F' },
    ])
    expect(result.plainText).toBe(
      [
        'Male line',
        '男声翻译',
        'Female echo',
        '女声翻译',
        'Short duet',
        'Duet echo',
        'Everyone',
        'Named male',
        'Named female',
      ].join('\n'),
    )
  })

  test('leaves ordinary bracketed or prefixed lyric text intact', () => {
    const raw = [
      '[00:01][Verse: 1]Keep me',
      '[00:02]M: keep me',
      '[00:03][v:1]Tagged',
      '[00:04][not-a-tag]Keep me too',
    ].join('\n')

    const result = parseLyrics(raw, true)
    expect(result.lines).toEqual([
      { timeMs: 1000, text: '[Verse: 1]Keep me' },
      { timeMs: 2000, text: 'M: keep me' },
      { timeMs: 3000, text: 'Tagged', voice: '1' },
      { timeMs: 4000, text: '[not-a-tag]Keep me too' },
    ])
  })

  test('keeps same-timestamp voices independent and closes only the tagged lane on blank timestamps', () => {
    const raw = [
      '[00:01][v:1][bg]Echo one',
      '[00:01][v:2]Line two',
      '[00:03][v:1][bg]',
      '[00:04]Main line',
    ].join('\n')

    const result = parseLyrics(raw, true)
    expect(result.lines).toEqual([
      {
        timeMs: 1000,
        endTimeMs: 3000,
        text: 'Echo one',
        voice: '1',
        background: true,
      },
      { timeMs: 1000, text: 'Line two', voice: '2' },
      { timeMs: 4000, text: 'Main line' },
    ])
    expect(result.plainText).toBe('Echo one\nLine two\nMain line')
  })
})

describe('timed blank closing regressions', () => {
  test('untagged blank only closes the latest default-voice line', () => {
    const parsed = parseLyrics(['[00:01]A', '[00:02]B', '[00:03]'].join('\n'))
    expect(parsed.lines).toEqual([
      { timeMs: 1000, text: 'A' },
      { timeMs: 2000, endTimeMs: 3000, text: 'B' },
    ])
  })

  test('closes another voice lane on the same timestamp as text', () => {
    const parsed = parseLyrics(
      [
        '[00:01][bg]echo',
        '[00:02][bg]',
        '[00:02]main',
      ].join('\n'),
    )
    expect(parsed.lines).toEqual([
      { timeMs: 1000, endTimeMs: 2000, text: 'echo', background: true },
      { timeMs: 2000, text: 'main' },
    ])
  })

  test('keeps same-lane same-timestamp text ahead of a blank', () => {
    const before = parseLyrics(
      ['[00:01][v:1]A', '[00:02][v:1]', '[00:02][v:1]B'].join('\n'),
    )
    expect(before.lines).toEqual([
      { timeMs: 1000, text: 'A', voice: '1' },
      { timeMs: 2000, text: 'B', voice: '1' },
    ])

    const after = parseLyrics(
      ['[00:01][v:1]A', '[00:02][v:1]B', '[00:02][v:1]'].join('\n'),
    )
    expect(after.lines).toEqual([
      { timeMs: 1000, text: 'A', voice: '1' },
      { timeMs: 2000, text: 'B', voice: '1' },
    ])
  })

  test('a simple blank after chorus handoff does not extend the earlier solo', () => {
    const parsed = parseLyrics(
      ['[00:01]Solo', '[00:05][D]Chorus', '[00:10]'].join('\n'),
    )
    expect(parsed.lines).toEqual([
      { timeMs: 1000, text: 'Solo' },
      { timeMs: 5000, text: 'Chorus', voice: 'D', role: 'D' },
    ])
  })

  test('a final blank does not revive voices already handed over by chorus lines', () => {
    const parsed = parseLyrics(
      [
        '[00:01]Solo',
        '[00:05][D]Chorus',
        '[00:10]Solo after',
        '[00:12]',
      ].join('\n'),
    )
    expect(parsed.lines).toEqual([
      { timeMs: 1000, text: 'Solo' },
      { timeMs: 5000, text: 'Chorus', voice: 'D', role: 'D' },
      { timeMs: 10000, endTimeMs: 12000, text: 'Solo after' },
    ])
  })
})
