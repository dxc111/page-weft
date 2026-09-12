import { randomBytes } from "node:crypto"
import type { IncomingMessage, ServerResponse } from "node:http"

export const sendHtml = (request: IncomingMessage, response: ServerResponse, html: string) => {
  const nonce = randomBytes(18).toString("base64")
  const body = html.replace(/<script\b/, `<script nonce="${nonce}"`)
  response.setHeader("Content-Type", "text/html; charset=utf-8")
  response.setHeader("Content-Length", Buffer.byteLength(body))
  response.setHeader("Cache-Control", "no-store")
  response.setHeader("X-Content-Type-Options", "nosniff")
  response.setHeader("Referrer-Policy", "no-referrer")
  response.setHeader("Content-Security-Policy", `default-src 'self'; script-src 'self' blob: 'nonce-${nonce}'; style-src 'self' 'unsafe-inline' https: http:; img-src 'self' data: blob: https: http:; font-src 'self' data: https: http:; frame-src 'self' blob:; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'`)
  response.end(request.method === "HEAD" ? undefined : body)
}
