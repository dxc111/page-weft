import { build as buildSite } from "vite"
import { build as bundle } from "esbuild"
import { execFile } from "node:child_process"
import { cp, mkdir, mkdtemp, readdir, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { promisify } from "node:util"
import config from "./vite.config.js"

const directory = fileURLToPath(new URL(".", import.meta.url))
await buildSite({ ...config, configFile: false })
await bundle({ entryPoints: [path.join(directory, "server/start.ts")], outfile: path.join(directory, "dist/server.mjs"), bundle: true, platform: "node", format: "esm", target: "node20" })
const temporary = await mkdtemp(path.join(tmpdir(), "pageweft-docs-package-"))
try {
  await promisify(execFile)("npm", ["pack", "--pack-destination", temporary], { cwd: path.dirname(directory), maxBuffer: 4 * 1024 * 1024 })
  const archives = (await readdir(temporary)).filter((name) => name.endsWith(".tgz"))
  if (archives.length !== 1) throw new Error("文档构建必须生成一个安装包")
  await mkdir(path.join(directory, "dist/public/downloads"), { recursive: true })
  await cp(path.join(temporary, archives[0]!), path.join(directory, "dist/public/downloads/pageweft.tgz"))
} finally { await rm(temporary, { recursive: true, force: true }) }
console.log("独立发布产物：docs/dist；启动：node docs/dist/server.mjs")
