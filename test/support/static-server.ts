import { createServer } from "node:http"
import { readFile, stat } from "node:fs/promises"
import path from "node:path"

export const serveDirectory = async (directory: string, prefix = "/") => {
  const root = path.resolve(directory)
  const types: Record<string, string> = {
    ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css",
    ".json": "application/json", ".svg": "image/svg+xml", ".woff2": "font/woff2", ".tgz": "application/gzip"
  }
  const server = createServer(async (request, response) => {
    try {
      const pathname = decodeURIComponent(new URL(request.url ?? "/", "http://localhost").pathname)
      if (!pathname.startsWith(prefix)) { response.writeHead(404).end(); return }
      let file = path.resolve(root, pathname.slice(prefix.length) || "index.html")
      const relative = path.relative(root, file)
      if (relative.startsWith("..") || path.isAbsolute(relative)) { response.writeHead(403).end(); return }
      if ((await stat(file)).isDirectory()) file = path.join(file, "index.html")
      response.writeHead(200, { "content-type": types[path.extname(file)] ?? "application/octet-stream" })
      response.end(await readFile(file))
    } catch { response.writeHead(404).end() }
  })
  await new Promise<void>((resolve, reject) => { server.once("error", reject); server.listen(0, "127.0.0.1", resolve) })
  const address = server.address()
  if (!address || typeof address === "string") throw new Error("静态测试服务未监听")
  return {
    url: `http://127.0.0.1:${address.port}${prefix}`,
    close: () => new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()))
  }
}
