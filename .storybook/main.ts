import type { StorybookConfig } from "@storybook/html-vite"
import { build as bundle } from "esbuild"
import path from "node:path"

const runtimeSourcePath = path.resolve("src/browser/runtime-source.ts")

const config: StorybookConfig = {
  stories: ["../stories/**/*.mdx", "../stories/**/*.stories.ts"],
  addons: ["@storybook/addon-docs"],
  framework: {
    name: "@storybook/html-vite",
    options: {}
  },
  viteFinal: async (viteConfig) => ({
    ...viteConfig,
    publicDir: false,
    plugins: [
      ...(viteConfig.plugins ?? []),
      {
        name: "storybook-browser-runtime",
        async load(id: string) {
          if (path.resolve(id) !== runtimeSourcePath) return undefined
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
          if (!source) throw new Error("Storybook 浏览器运行时构建未产生输出")
          return `export default ${JSON.stringify(source)}`
        }
      }
    ]
  })
}

export default config
