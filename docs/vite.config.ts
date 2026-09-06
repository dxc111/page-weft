import { defineConfig } from "vite"
import { fileURLToPath } from "node:url"
import { runtimeVitePlugin } from "../build/browser-runtime.js"
import { sourceApi } from "./server/source-api.js"

const root = fileURLToPath(new URL(".", import.meta.url))
export default defineConfig({
  root,
  base: "./",
  plugins: [runtimeVitePlugin(fileURLToPath(new URL("..", import.meta.url))), {
    name: "docs-source-api",
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        void sourceApi(request, response).then((handled) => { if (!handled) next() }, next)
      })
    }
  }],
  build: { outDir: "dist/public", target: "chrome120", emptyOutDir: true },
  server: { host: "127.0.0.1", port: 6006, strictPort: true, fs: { allow: [fileURLToPath(new URL("..", import.meta.url))] } }
})
