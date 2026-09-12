import { readFile } from "node:fs/promises"
import type { IncomingMessage, ServerResponse } from "node:http"
import path from "node:path"
import { sendHtml } from "../docs/server/html-response.js"

export default async (request: IncomingMessage, response: ServerResponse) => {
  if (request.method !== "GET" && request.method !== "HEAD") {
    response.setHeader("Allow", "GET, HEAD")
    response.writeHead(405).end()
    return
  }
  try {
    sendHtml(request, response, await readFile(path.join(process.cwd(), "docs/dist/public/index.html"), "utf8"))
  } catch {
    response.writeHead(500, { "Cache-Control": "no-store" }).end("Unable to load Pageweft")
  }
}
