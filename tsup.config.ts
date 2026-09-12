import { defineConfig } from "tsup"
import { runtimeSourcePlugin } from "./build/browser-runtime.js"
import { copyFile, mkdir } from "node:fs/promises"
import path from "node:path"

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
      cli: "src/cli.ts",
      pdf: "src/pdf.ts"
    },
    format: ["esm"],
    platform: "node",
    target: "node20",
    dts: true,
    sourcemap: true,
    splitting: false,
    clean: true,
    esbuildPlugins: [runtimeSourcePlugin()]
  },
  {
    entry: {
      index: "src/index.ts"
    },
    format: ["esm"],
    platform: "browser",
    noExternal: ["effect"],
    minify: true,
    target: "chrome120",
    dts: true,
    sourcemap: true,
    splitting: false,
    clean: false,
    esbuildPlugins: [runtimeSourcePlugin()]
  },
  {
    entry: {
      app: "src/browser/app.ts",
      render: "src/browser/render.ts"
    },
    format: ["esm"],
    platform: "browser",
    noExternal: ["effect"],
    minify: true,
    target: "chrome120",
    outDir: "dist/public",
    dts: false,
    sourcemap: true,
    splitting: false,
    clean: false,
    onSuccess: copyStudioAssets,
    esbuildPlugins: [runtimeSourcePlugin()]
  }
])
