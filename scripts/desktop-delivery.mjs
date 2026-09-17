import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { readFile, readdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { build, version as esbuildVersion } from 'esbuild'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const target = process.argv[2]
if (!target) throw new Error('Usage: node scripts/desktop-delivery.mjs <desktop-checkout>')
const desktop = path.resolve(target)
const packagePath = path.join(desktop, 'package.json')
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
const commands = ['pnpm run build', 'esbuild src/pdf.ts --bundle --platform=node --format=esm --target=node20 --minify']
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
const git = args => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim()
const packageJson = JSON.parse(await readFile(packagePath, 'utf8'))
packageJson.pageweftDelivery = {
  version: JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8')).version,
  source: { commit: git(['rev-parse', 'HEAD']), dirty: !!git(['status', '--porcelain', '--untracked-files=all', '--', 'src', 'build', 'public', ...configuration]),
    ...source },
  build: { node: process.version, esbuild: esbuildVersion, commands },
  files: Object.fromEntries(Object.entries(files).map(([name, bytes]) => [name, sha256(bytes)]))
}
for (const [name, bytes] of Object.entries(files)) await writeFile(path.join(desktop, 'src/renderer/public/print', name), bytes)
await writeFile(packagePath, JSON.stringify(packageJson, null, 2) + '\n')
for (const [name, expected] of Object.entries(packageJson.pageweftDelivery.files)) {
  const bytes = await readFile(path.join(desktop, 'src/renderer/public/print', name))
  if (sha256(bytes) !== expected) throw new Error(`Pageweft delivery verification failed: ${name}`)
}
console.log(`Pageweft artifacts delivered and verified: ${source.sha256}`)
