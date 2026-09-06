import { build, type Plugin } from "esbuild"
import path from "node:path"
import type { Plugin as VitePlugin } from "vite"

const runtimeSource = (root: string) => path.join(root, "src/browser/runtime-source.ts")
const bundleRuntime = async (root: string) => {
  const result = await build({
    absWorkingDir: root, entryPoints: ["src/browser/browser-runtime.ts"], bundle: true,
    format: "esm", platform: "browser", target: "chrome120", minify: true, write: false, metafile: true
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
      if (path.resolve(loadedPath) !== runtimeSource(root)) return undefined
      const result = await bundleRuntime(root)
      return { contents: result.code, loader: "js", watchFiles: result.inputs }
    })
  }
})

export const runtimeVitePlugin = (root = process.cwd()): VitePlugin => {
  let inputs = new Set<string>()
  return {
    name: "embedded-browser-runtime",
    async load(id) {
      if (id.split("?")[0] !== runtimeSource(root)) return undefined
      const result = await bundleRuntime(root)
      inputs = new Set(result.inputs)
      for (const file of inputs) this.addWatchFile(file)
      return result.code
    },
    handleHotUpdate(context) {
      if (!inputs.has(context.file)) return
      const module = context.server.moduleGraph.getModuleById(runtimeSource(root))
      if (!module) return
      context.server.moduleGraph.invalidateModule(module)
      // The runtime lives inside an iframe; reload the page to replace that realm too.
      context.server.ws.send({ type: "full-reload" })
      return []
    }
  }
}
