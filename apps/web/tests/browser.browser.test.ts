import { expect, test } from 'bun:test'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runFixturePage } from './browser'

test('runFixturePage rejects an uncaught error even if a later script reports success', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'miusk-pageerror-'))
  try {
    const path = join(dir, 'error.html')
    await writeFile(path, `<body>
      <script>throw new Error('fixture exploded')</script>
      <script>document.body.dataset.result = 'passed'</script>
    `)
    await expect(runFixturePage(path)).rejects.toThrow(/result=passed[\s\S]*fixture exploded/)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}, 20000)
