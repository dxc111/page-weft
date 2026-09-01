import { readFile } from "node:fs/promises"
import { createServer, type IncomingMessage, type ServerResponse } from "node:http"
import path from "node:path"
import { Cause, Effect, Exit, ManagedRuntime, Option } from "effect"
import { decodeRenderRequest, exampleRequest, paginationCapabilities, type AppError } from "./contract.js"
import { makeRenderServiceLive, renderPdf } from "./renderer.js"

const maxBodyBytes = 2 * 1024 * 1024
const port = Math.min(65_535, Math.max(1, Number.parseInt(process.env.PORT ?? "4173", 10) || 4173))
const publicDir = path.resolve(process.cwd(), "public")
const runtime = ManagedRuntime.make(makeRenderServiceLive(`http://127.0.0.1:${port}/render.html`))

const staticFiles = new Map<string, readonly [string, string]>([
  ["/", ["index.html", "text/html; charset=utf-8"]],
  ["/base.css", ["base.css", "text/css; charset=utf-8"]],
  ["/studio.css", ["studio.css", "text/css; charset=utf-8"]],
  ["/app.js", ["app.js", "text/javascript; charset=utf-8"]],
  ["/render.html", ["render.html", "text/html; charset=utf-8"]],
  ["/render.js", ["render.js", "text/javascript; charset=utf-8"]],
  ["/pagination/geometry.js", ["pagination/geometry.js", "text/javascript; charset=utf-8"]],
  ["/pagination/extensions.js", ["pagination/extensions.js", "text/javascript; charset=utf-8"]],
  ["/pagination/footnote-css.js", ["pagination/footnote-css.js", "text/javascript; charset=utf-8"]],
  ["/pagination/footnote-flow.js", ["pagination/footnote-flow.js", "text/javascript; charset=utf-8"]],
  ["/pagination/footnotes.js", ["pagination/footnotes.js", "text/javascript; charset=utf-8"]],
  ["/pagination/layout-run.js", ["pagination/layout-run.js", "text/javascript; charset=utf-8"]],
  ["/pagination/list.js", ["pagination/list.js", "text/javascript; charset=utf-8"]],
  ["/pagination/metrics.js", ["pagination/metrics.js", "text/javascript; charset=utf-8"]],
  ["/pagination/page-rules.js", ["pagination/page-rules.js", "text/javascript; charset=utf-8"]],
  ["/pagination/page-writer.js", ["pagination/page-writer.js", "text/javascript; charset=utf-8"]],
  ["/pagination/paginator.js", ["pagination/paginator.js", "text/javascript; charset=utf-8"]],
  ["/pagination/table.js", ["pagination/table.js", "text/javascript; charset=utf-8"]],
  ["/pagination/text.js", ["pagination/text.js", "text/javascript; charset=utf-8"]]
])

const securityHeaders = {
  "content-security-policy":
    "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; connect-src 'self'; frame-src 'self' blob:; object-src 'none'; base-uri 'none'; form-action 'none'",
  "cross-origin-opener-policy": "same-origin",
  "referrer-policy": "no-referrer",
  "x-content-type-options": "nosniff"
}

const renderSecurityHeaders = {
  ...securityHeaders,
  "content-security-policy":
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'"
}

class RequestError extends Error {
  constructor(
    message: string,
    readonly status: number
  ) {
    super(message)
  }
}

const sendJson = (response: ServerResponse, status: number, value: unknown) => {
  response.writeHead(status, {
    ...securityHeaders,
    "cache-control": "no-store",
    "content-type": "application/json; charset=utf-8"
  })
  response.end(JSON.stringify(value))
}

const readJson = (request: IncomingMessage): Promise<unknown> =>
  new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    let size = 0
    let settled = false

    request.on("data", (chunk: Buffer) => {
      if (settled) return
      size += chunk.length
      if (size > maxBodyBytes) {
        settled = true
        request.resume()
        reject(new RequestError("请求体不能超过 2 MiB", 413))
        return
      }
      chunks.push(chunk)
    })
    request.on("end", () => {
      if (settled) return
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")))
      } catch {
        reject(new RequestError("请求体必须是合法 JSON", 400))
      }
    })
    request.on("error", (error) => {
      if (!settled) reject(error)
    })
  })

const appErrorStatus = (error: AppError) => {
  switch (error._tag) {
    case "InputError":
      return 400
    case "RenderTimeoutError":
      return 504
    case "BrowserStartupError":
      return 503
    case "RenderError":
      return 500
  }
}

const sendRenderFailure = (response: ServerResponse, cause: Cause.Cause<AppError>) => {
  const failure = Cause.failureOption(cause)
  if (Option.isSome(failure)) {
    sendJson(response, appErrorStatus(failure.value), {
      error: failure.value.message,
      type: failure.value._tag
    })
    return
  }
  sendJson(response, 500, { error: "渲染器发生未预期错误", type: "InternalError" })
  console.error(Cause.pretty(cause))
}

const sendStatic = async (response: ServerResponse, file: readonly [string, string]) => {
  const body = await readFile(path.join(publicDir, file[0]))
  const headers = file[0] === "render.html" ? renderSecurityHeaders : securityHeaders
  response.writeHead(200, {
    ...headers,
    "cache-control": "no-cache",
    "content-type": file[1]
  })
  response.end(body)
}

const handleRender = async (request: IncomingMessage, response: ServerResponse) => {
  if (!request.headers["content-type"]?.startsWith("application/json")) {
    throw new RequestError("Content-Type 必须是 application/json", 415)
  }
  const body = await readJson(request)
  const result = await runtime.runPromiseExit(
    decodeRenderRequest(body).pipe(Effect.flatMap(renderPdf))
  )

  if (Exit.isFailure(result)) {
    sendRenderFailure(response, result.cause)
    return
  }

  response.writeHead(200, {
    ...securityHeaders,
    "cache-control": "no-store",
    "content-disposition": "attachment; filename=document.pdf",
    "content-type": "application/pdf",
    "content-length": result.value.bytes.byteLength,
    "x-html2pdf-report": encodeURIComponent(JSON.stringify(result.value.report))
  })
  response.end(Buffer.from(result.value.bytes))
}

const handle = async (request: IncomingMessage, response: ServerResponse) => {
  try {
    const pathname = new URL(request.url ?? "/", "http://localhost").pathname
    const staticFile = staticFiles.get(pathname)
    if (request.method === "GET" && staticFile) return await sendStatic(response, staticFile)
    if (request.method === "GET" && pathname === "/health") {
      return sendJson(response, 200, { status: "ok" })
    }
    if (request.method === "GET" && pathname === "/api/capabilities") {
      return sendJson(response, 200, paginationCapabilities)
    }
    if (request.method === "GET" && pathname === "/api/example") {
      return sendJson(response, 200, exampleRequest)
    }
    if (request.method === "POST" && pathname === "/api/render") {
      return await handleRender(request, response)
    }
    sendJson(response, 404, { error: "Not found" })
  } catch (error) {
    const status = error instanceof RequestError ? error.status : 500
    const message = error instanceof Error ? error.message : "Internal server error"
    sendJson(response, status, { error: message })
  }
}

const server = createServer((request, response) => void handle(request, response))
server.listen(port, "127.0.0.1", () => {
  console.log(`html2pdf studio: http://127.0.0.1:${port}`)
})

const shutdown = () => {
  server.close(() => void runtime.dispose())
}

process.once("SIGINT", shutdown)
process.once("SIGTERM", shutdown)
