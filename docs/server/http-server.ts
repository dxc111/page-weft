import { createServer } from "node:http"
import { readFile, stat } from "node:fs/promises"
import path from "node:path"
import { sourceApi } from "./source-api.js"
import { sendHtml } from "./html-response.js"

export const createDocsServer = (root: string, basePath = "/") => {
  const prefix = `/${basePath.split("/").filter(Boolean).join("/")}${basePath === "/" ? "" : "/"}`
  const types: Record<string, string> = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".json": "application/json", ".tgz": "application/gzip", ".svg": "image/svg+xml", ".ico": "image/x-icon" }
  return createServer((request, response) => {
    void (async () => {
      response.setHeader("X-Content-Type-Options", "nosniff")
      response.setHeader("Referrer-Policy", "no-referrer")
      const pathname = new URL(request.url ?? "/", "http://docs.local").pathname
      if (pathname === prefix.slice(0, -1)) { response.writeHead(308, { Location: prefix }); response.end(); return }
      if (!pathname.startsWith(prefix)) { response.writeHead(404); response.end(); return }
      if (await sourceApi(request, response)) return
      if (request.method !== "GET" && request.method !== "HEAD") { response.writeHead(405); response.end(); return }
      const relative = decodeURIComponent(pathname.slice(prefix.length)) || "index.html"
      const file = path.resolve(root, relative)
      if (!file.startsWith(path.resolve(root) + path.sep) || relative.split("/").some((part) => part.startsWith("."))) {
        response.writeHead(404); response.end(); return
      }
      const info = await stat(file)
      if (!info.isFile()) { response.writeHead(404); response.end(); return }
      const contents = await readFile(file)
      if (path.extname(file) === ".html") { sendHtml(request, response, contents.toString("utf8")); return }
      response.setHeader("Content-Type", types[path.extname(file)] ?? "application/octet-stream")
      response.setHeader("Content-Length", contents.byteLength)
      response.setHeader("Cache-Control", "public, max-age=3600")
      response.end(request.method === "HEAD" ? undefined : contents)
    })().catch(() => { if (!response.headersSent) response.writeHead(404); response.end() })
  })
}
