import { createServer } from "node:http"
import { readFile, stat } from "node:fs/promises"
import path from "node:path"
import { randomBytes } from "node:crypto"
import { sourceApi } from "./source-api.js"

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
      const nonce = path.extname(file) === '.html' ? randomBytes(18).toString('base64') : undefined
      const contents = await readFile(file)
      const body = nonce ? contents.toString('utf8').replace(/<script\b/, `<script nonce="${nonce}"`) : contents
      response.setHeader("Content-Type", types[path.extname(file)] ?? "application/octet-stream")
      response.setHeader("Content-Length", Buffer.byteLength(body))
      response.setHeader("Cache-Control", path.extname(file) === ".html" ? "no-cache" : "public, max-age=3600")
      response.setHeader("Content-Security-Policy", `default-src 'self'; script-src 'self' blob:${nonce ? ` 'nonce-${nonce}'` : ''}; style-src 'self' 'unsafe-inline' https: http:; img-src 'self' data: blob: https: http:; font-src 'self' data: https: http:; frame-src 'self' blob:; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'`)
      response.end(request.method === "HEAD" ? undefined : body)
    })().catch(() => { if (!response.headersSent) response.writeHead(404); response.end() })
  })
}
