import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { readFile, readdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const target = process.argv[2]
if (!target) throw new Error('Usage: node scripts/desktop-delivery.mjs <desktop-checkout>')
const desktop = path.resolve(target)
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex')
const configuration = ['package.json', 'pnpm-lock.yaml', 'tsconfig.json', 'tsup.config.ts', 'LICENSE', 'scripts/desktop-delivery.mjs']
const digest = async () => {
  const inputs = [...configuration]
  for (const directory of ['src', 'build', 'public']) {
    for (const entry of await readdir(path.join(root, directory), { recursive: true, withFileTypes: true })) {
      if (entry.isFile()) inputs.push(path.relative(root, path.join(entry.parentPath ?? entry.path, entry.name)))
    }
  }
  inputs.sort()
  const hash = createHash('sha256')
  for (const file of inputs) hash.update(file).update('\0').update(await readFile(path.join(root, file))).update('\0')
  return { sha256: hash.digest('hex'), inputs }
}
const source = await digest()
execFileSync('pnpm', ['run', 'build'], { cwd: root, stdio: 'inherit' })
const pdf = await build({ absWorkingDir: root, entryPoints: ['src/pdf.ts'], bundle: true,
  platform: 'node', format: 'esm', target: 'node20', minify: true, write: false })
if ((await digest()).sha256 !== source.sha256) throw new Error('SDK inputs changed during the delivery build; retry after edits finish')
const map = JSON.parse(await readFile(path.join(root, 'dist/index.js.map'), 'utf8'))
map.file = 'pageweft.esm.js'
const files = {
  'pageweft.esm.js': (await readFile(path.join(root, 'dist/index.js'), 'utf8')).replace('sourceMappingURL=index.js.map', 'sourceMappingURL=pageweft.esm.js.map'),
  'pageweft.esm.js.map': JSON.stringify(map),
  'pageweft-pdf.esm.js': pdf.outputFiles[0].contents,
  'pageweft.LICENSE.txt': `Pageweft\n\n${await readFile(path.join(root, 'LICENSE'), 'utf8')}\nBundled Effect\n\n${await readFile(path.join(root, 'node_modules/effect/LICENSE'), 'utf8')}\nBundled pdf-lib\n\n${await readFile(path.join(root, 'node_modules/pdf-lib/LICENSE.md'), 'utf8')}`
}
for (const [name, bytes] of Object.entries(files)) await writeFile(path.join(desktop, 'src/renderer/public/print', name), bytes)
for (const [name, expected] of Object.entries(files)) {
  const bytes = await readFile(path.join(desktop, 'src/renderer/public/print', name))
  if (sha256(bytes) !== sha256(expected)) throw new Error(`Pageweft delivery verification failed: ${name}`)
}
console.log(`Pageweft artifacts delivered and verified: ${source.sha256}`)
