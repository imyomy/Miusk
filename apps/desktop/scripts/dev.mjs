import { resolve } from 'node:path'

const desktop = resolve(import.meta.dir, '..')
const web = resolve(desktop, '../web')
let server
let child
let signalCode

function stop(code) {
  signalCode = code
  child?.kill()
}

process.on('SIGINT', () => stop(130))
process.on('SIGTERM', () => stop(143))
process.on('exit', () => child?.kill())

async function run(cmd, env = process.env) {
  child = Bun.spawn(cmd, { cwd: desktop, env, stdio: ['inherit', 'inherit', 'inherit'] })
  try {
    return await child.exited
  } finally {
    child = undefined
  }
}

async function waitForExternalRenderer(url) {
  const deadline = Date.now() + 30_000
  while (Date.now() < deadline && !signalCode) {
    const response = await fetch(url, { signal: AbortSignal.timeout(1000) }).catch(() => null)
    await response?.body?.cancel()
    if (response?.ok) return
    await Bun.sleep(200)
  }
  if (!signalCode) throw new Error(`Renderer did not become ready at ${url} within 30 seconds`)
}

async function main() {
  const status = await run([process.execPath, 'scripts/build.mjs', '--skip-renderer'])
  if (status !== 0 || signalCode) return status

  let url = process.env.MIUSK_DESKTOP_DEV_URL
  if (url) {
    await waitForExternalRenderer(url)
  } else {
    process.chdir(web)
    const { createServer } = await import(Bun.resolveSync('vite', web))
    server = await createServer({
      root: web,
      configFile: resolve(web, 'vite.config.ts'),
      server: { host: '127.0.0.1', strictPort: true },
    })
    if (signalCode) return signalCode
    await server.listen()
    url = server.resolvedUrls?.local[0]
    if (!url) throw new Error('Vite did not provide a local renderer URL')
  }

  if (signalCode) return signalCode
  const { default: electron } = await import('electron')
  if (signalCode) return signalCode
  return run([electron, '.'], { ...process.env, MIUSK_DESKTOP_DEV_URL: url })
}

try {
  process.exitCode = await main()
} finally {
  await server?.close()
  if (signalCode) process.exitCode = signalCode
}
