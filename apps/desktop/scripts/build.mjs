import { copyFile, cp, mkdir, rm, stat } from 'node:fs/promises'
import { basename, resolve } from 'node:path'

process.chdir(resolve(import.meta.dir, '..'))

const skipRenderer = process.argv.includes('--skip-renderer')
const renderer = '../web/dist'
if (!skipRenderer && !(await stat(`${renderer}/index.html`).catch(() => null))?.isFile()) {
  throw new Error('Missing apps/web/dist/index.html. Run bun --filter @miusk/web build first or use --skip-renderer for development.')
}

await Bun.build({
  entrypoints: ['src/main/index.ts', 'src/preload/index.ts'],
  root: 'src',
  outdir: 'dist',
  naming: '[dir]/[name].cjs',
  target: 'node',
  format: 'cjs',
  external: ['electron'],
})

await mkdir('dist/assets', { recursive: true })
await mkdir('build', { recursive: true })
await copyFile('../web/public/icon-512.png', 'dist/assets/icon.png')
await copyFile('../web/public/icon-512.png', 'build/icon.png')
await copyFile('../web/public/icon-192.png', 'dist/assets/tray-icon.png')

if (!skipRenderer) {
  await rm('dist/renderer', { recursive: true, force: true })
  await cp(renderer, 'dist/renderer', {
    recursive: true,
    filter: path => !/^(?:sw\.js|\.assetsignore)$|\.(?:gz|br)$/.test(basename(path)),
  })
}
