import { expect, test } from 'bun:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { launchChromium } from './browser'

test('listening reports preserve calendar navigation, rankings and measured duration in Chromium', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'miusk-reports-'))
  const browser = await launchChromium()
  try {
    await Bun.build({
      entrypoints: [join(import.meta.dir, 'reports.fixture.jsx')],
      outdir: dir,
      minify: true,
      define: { 'process.env.NODE_ENV': '"production"' },
      plugins: [
        {
          name: 'offline-reports',
          setup(build) {
            build.onResolve(
              {
                filter:
                  /^(~icons\/|@\/api\/(loader|use-connection)$|@\/features\/(player\/player-context|music\/track-detail-drawer)$|\.\/artwork$|@\/features\/music\/artwork$)/,
              },
              ({ path }) => ({ path, namespace: 'stub' }),
            )
            build.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({
              contents: `
              export default () => null
              export const ArtworkImage = () => null
              export const TrackDetailDrawer = ({ trackId }) => trackId ? <span>Detail {trackId}</span> : null
              export const usePlayer = () => ({
                playTrack: (_, queue) => document.body.dataset.queue = queue.map(track => track.id).join(',')
              })
              export const useConnectionSnapshot = () => ({ connection: { serverUrl: 'http://localhost:8080' } })
              export const loadApi = (_, fn) => fn({ collection: { getListeningReport: window.report } })
            `,
              loader: 'jsx',
            }))
          },
        },
      ],
    })
    const html = join(dir, 'index.html')
    await Bun.write(
      html,
      '<!doctype html><meta charset="utf-8"><body><script src="reports.fixture.js"></script></body>',
    )
    const page = await browser.newPage({
      timezoneId: 'Asia/Taipei',
      viewport: { width: 1440, height: 960 },
    })
    const errors: string[] = []
    page.on('pageerror', error => errors.push(error.message))
    page.setDefaultTimeout(3000)
    await page.clock.setFixedTime(new Date('2026-12-31T10:00:00Z'))
    await page.goto(pathToFileURL(html).href)
    const text = (value: string) => page.getByText(value, { exact: true })
    const bars = page.locator('button[aria-pressed]')
    await text('来自 2 次，另有 2 次未记录').waitFor()
    expect(await bars.count()).toBe(31)
    const content = await page.locator('body').innerText()
    for (const label of [
      '4 次',
      '3 分钟',
      '2 首',
      '1 位',
      '按日分布',
      '播放最多的曲目',
      '播放最多的专辑',
      '播放最多的艺术家',
      '已移除曲目',
      'removed-track-1234',
      'Web 播放器',
      '原生客户端',
      'Scrobble',
      '未记录来源',
      '未记录设备',
      '设备 abcdefgh',
      '另有 3 条未报告时区的播放记录未归入任何日历周期。',
    ]) {
      expect(content).toContain(label)
    }
    expect(await page.locator('a[href="/albums/a"]').innerText()).toBe('Live')
    expect(await page.locator('a[href="/artists/p"]').innerText()).toBe('Oscar Peterson')
    const removed = page.locator('li').filter({ hasText: '已移除曲目' })
    expect(await removed.innerText()).toContain('1 次')
    expect(await removed.locator('button, a').count()).toBe(0)
    await page.getByLabel('播放「Night Train」').click()
    expect(await page.locator('body').getAttribute('data-queue')).toBe('t')
    await text('Night Train').click()
    await text('Detail t').waitFor()
    await text('时长').click()
    await bars.nth(1).focus()
    expect(await page.locator('p[aria-live]').innerText()).toContain('2026-12-02 · 0 次')
    await page.getByLabel('关闭提示').click()
    expect(await page.locator('[data-slot="alert"]').count()).toBe(0)
    await page.setViewportSize({ width: 375, height: 812 })
    await text('周').click()
    await text('4 次未提供时长').waitFor()
    expect(await page.locator('dl').innerText()).toContain('未记录')
    expect(await page.locator('body').innerText()).not.toContain('分钟')
    expect(await page.locator('[data-slot="alert"]').count()).toBe(0)
    expect(await bars.count()).toBe(7)
    await text('年').click()
    await text('按月分布').waitFor()
    expect(await page.locator('[data-slot="alert"]').count()).toBe(0)
    expect(await bars.count()).toBe(12)
    await text('覆盖全部 4 次').waitFor()
    expect(await removed.innerText()).toContain('1 分钟')
    expect(await page.locator('dl').innerText()).toContain('6 分钟')
    await text('下期').click()
    await text('本周期暂无播放记录').waitFor()
    await page.getByText('查看最近有记录的周期').click()
    await text('2026-01-01 – 2026-12-31').waitFor()
    await text('上期').click()
    await text('2025-01-01 – 2025-12-31').waitFor()
    await text('今年').click()
    await text('2026-01-01 – 2026-12-31').waitFor()
    await page.getByLabel('选择周期').click()
    await page.getByRole('option', { name: '2025 年' }).click()
    await text('2025-01-01 – 2025-12-31').waitFor()
    expect(errors).toEqual([])
  } finally {
    await browser.close()
    await rm(dir, { recursive: true, force: true })
  }
}, 30000)
