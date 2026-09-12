import { build, type Plugin } from "esbuild"
import path from "node:path"
import type { Plugin as VitePlugin } from "vite"

const runtimeEntries: Readonly<Record<string, string>> = {
  "runtime-source.ts": "browser-runtime.ts",
  "preparation-runtime-source.ts": "preparation-runtime.ts"
}
const runtimeEntry = (root: string, source: string) =>
  path.dirname(source) === path.join(root, "src/browser") ? runtimeEntries[path.basename(source)] : undefined

const bundleRuntime = async (root: string, entry: string) => {
  const preparation = entry === "preparation-runtime.ts"
  const result = await build({
    absWorkingDir: root, entryPoints: [`src/browser/${entry}`], bundle: true,
    format: preparation ? "iife" : "esm", ...(preparation ? { globalName: "PageweftPreparation" } : {}),
    platform: "browser", target: "chrome120", minify: true, write: false, metafile: true
  })
  const source = result.outputFiles[0]?.text
  if (!source) throw new Error("浏览器运行时构建未产生输出")
  return {
    code: `export default ${JSON.stringify(source)}`,
    inputs: Object.keys(result.metafile.inputs).map((file) => path.resolve(root, file))
  }
}

export const runtimeSourcePlugin = (root = process.cwd()): Plugin => ({
  name: "embedded-browser-runtime",
  setup(builder) {
    builder.onLoad({ filter: /runtime-source\.ts$/ }, async ({ path: loadedPath }) => {
      const entry = runtimeEntry(root, path.resolve(loadedPath))
      if (!entry) return undefined
      const result = await bundleRuntime(root, entry)
      return { contents: result.code, loader: "js", watchFiles: result.inputs }
    })
  }
})

export const runtimeVitePlugin = (root = process.cwd()): VitePlugin => {
  const inputs = new Map<string, Set<string>>()
  return {
    name: "embedded-browser-runtime",
    async load(id) {
      const source = id.split("?")[0]!
      const entry = runtimeEntry(root, source)
      if (!entry) return undefined
      const result = await bundleRuntime(root, entry)
      inputs.set(source, new Set(result.inputs))
      for (const file of result.inputs) this.addWatchFile(file)
      return result.code
    },
    handleHotUpdate(context) {
      let changed = false
      for (const [source, dependencies] of inputs) {
        if (!dependencies.has(context.file)) continue
        const module = context.server.moduleGraph.getModuleById(source)
        if (!module) continue
        context.server.moduleGraph.invalidateModule(module)
        changed = true
      }
      if (!changed) return
      // The runtime lives inside an iframe; reload the page to replace that realm too.
      context.server.ws.send({ type: "full-reload" })
      return []
    }
  }
}
