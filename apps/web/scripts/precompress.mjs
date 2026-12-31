import { readdir, readFile, stat, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { brotliCompress, constants as zlibConstants, gzip } from 'node:zlib'
import { promisify } from 'node:util'

const brotliCompressAsync = promisify(brotliCompress)
const gzipAsync = promisify(gzip)

const COMPRESSIBLE_EXTENSIONS = new Set([
  '.css',
  '.html',
  '.js',
  '.json',
  '.mjs',
  '.svg',
  '.txt',
  '.webmanifest',
  '.xml',
])
const MIN_BYTES = 1024

const rootDir = path.dirname(fileURLToPath(import.meta.url))
const defaultClientDir = path.resolve(rootDir, '..', 'dist')

async function walk(directory) {
  const entries = await readdir(directory, { withFileTypes: true })
  const files = []
  for (const entry of entries) {
    const absolute = path.join(directory, entry.name)
    if (entry.isDirectory()) {
      files.push(...await walk(absolute))
    } else if (entry.isFile()) {
      files.push(absolute)
    }
  }
  return files
}

async function isFresh(candidate, sourceMtimeMs) {
  try {
    const info = await stat(candidate)
    return info.mtimeMs >= sourceMtimeMs
  } catch {
    return false
  }
}

export async function precompressDirectory(clientDir) {
  const files = await walk(clientDir)
  let compressedCount = 0
  await Promise.all(files.map(async (file) => {
    const extension = path.extname(file).toLowerCase()
    if (!COMPRESSIBLE_EXTENSIONS.has(extension)) return
    if (file.endsWith('.br') || file.endsWith('.gz')) return
    const info = await stat(file)
    if (info.size < MIN_BYTES) return
    if (await isFresh(`${file}.br`, info.mtimeMs) && await isFresh(`${file}.gz`, info.mtimeMs)) {
      return
    }
    const input = await readFile(file)
    const [brotli, gzipped] = await Promise.all([
      brotliCompressAsync(input, {
        params: {
          [zlibConstants.BROTLI_PARAM_QUALITY]: 11,
          [zlibConstants.BROTLI_PARAM_MODE]: zlibConstants.BROTLI_MODE_TEXT,
        },
      }),
      gzipAsync(input, { level: 9 }),
    ])
    await Promise.all([
      writeFile(`${file}.br`, brotli),
      writeFile(`${file}.gz`, gzipped),
    ])
    compressedCount++
  }))
  return compressedCount
}

async function main() {
  const compressedCount = await precompressDirectory(defaultClientDir)
  console.log(
    `[precompress] wrote ${compressedCount * 2} precompressed files in ${path.relative(process.cwd(), defaultClientDir)}`,
  )
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error('[precompress] failed:', error)
    process.exitCode = 1
  })
}
