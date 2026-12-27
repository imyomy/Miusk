import { mkdir, readdir } from 'node:fs/promises'
import { join } from 'node:path'

const output = process.argv[2]
await mkdir(output, { recursive: true })
const manifests = []
for (const name of (await readdir(import.meta.dir)).sort()) {
  const root = join(import.meta.dir, name)
  const file = Bun.file(join(root, 'manifest.json'))
  if (!(await file.exists())) continue
  const manifest = await file.json()
  if (manifest.id !== name || !/^[a-z][a-z0-9-]*$/.test(name)) throw Error(name)
  const build = await Bun.build({ entrypoints: [join(root, 'index.ts')], format: 'iife' })
  if (!build.success || build.outputs.length !== 1) throw new AggregateError(build.logs)
  await Bun.write(join(output, name + '.js'), build.outputs[0])
  manifests.push(manifest)
}
await Bun.write(join(output, 'index.json'), JSON.stringify(manifests))
