import { defineConfig } from "tsup"
import { build as bundle, type Plugin } from "esbuild"
import { copyFile, mkdir } from "node:fs/promises"
import path from "node:path"

const runtimeSourcePath = path.resolve("src/browser/runtime-source.ts")
const runtimeSourcePlugin: Plugin = {
  name: "embedded-browser-runtime",
  setup(build) {
    build.onLoad({ filter: /runtime-source\.ts$/ }, async ({ path: loadedPath }) => {
      if (path.resolve(loadedPath) !== runtimeSourcePath) return undefined
      const result = await bundle({
        entryPoints: [path.resolve("src/browser/browser-runtime.ts")],
        bundle: true,
        format: "esm",
        platform: "browser",
        target: "chrome120",
        minify: true,
        write: false
      })
      const source = result.outputFiles[0]?.text
      if (!source) throw new Error("浏览器运行时构建未产生输出")
      return { contents: `export default ${JSON.stringify(source)}`, loader: "js" }
    })
  }
}

const copyStudioAssets = async () => {
  await mkdir("dist/public", { recursive: true })
  await Promise.all(["index.html", "base.css", "studio.css"].map((file) =>
    copyFile(path.join("public", file), path.join("dist/public", file))
  ))
}

export default defineConfig([
  {
    entry: {
      node: "src/node.ts",
      cli: "src/cli.ts"
    },
    format: ["esm"],
    platform: "node",
    target: "node20",
    dts: true,
    sourcemap: true,
    splitting: false,
    clean: true
  },
  {
    entry: {
      index: "src/index.ts"
    },
    format: ["esm"],
    platform: "browser",
    target: "chrome120",
    dts: true,
    sourcemap: true,
    splitting: false,
    clean: false,
    esbuildPlugins: [runtimeSourcePlugin]
  },
  {
    entry: {
      app: "src/browser/app.ts",
      render: "src/browser/render.ts"
    },
    format: ["esm"],
    platform: "browser",
    target: "chrome120",
    outDir: "dist/public",
    dts: false,
    sourcemap: true,
    splitting: false,
    clean: false,
    onSuccess: copyStudioAssets,
    esbuildPlugins: [runtimeSourcePlugin]
  }
])
