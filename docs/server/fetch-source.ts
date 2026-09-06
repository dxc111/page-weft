import http from "node:http"
import https from "node:https"
import { publicUrl, resolvePublicHost } from "./public-url.js"

export type SourceResponse = Readonly<{ html: string; url: string; contentType: string }>

/** Resolve once and pin the connection to that checked address, including redirects. */
export const fetchSource = async (value: string, signal: AbortSignal, kind: "html" | "css" = "html"): Promise<SourceResponse> => {
  let url = publicUrl(value)
  for (let redirects = 0; redirects <= 4; redirects++) {
    signal.throwIfAborted()
    const address = await resolvePublicHost(url, signal)
    signal.throwIfAborted()
    const response = await new Promise<http.IncomingMessage>((resolve, reject) => {
      const request = (url.protocol === "https:" ? https : http).get(url, {
        signal, family: address.family,
        lookup: (_host, _options, callback) => callback(null, address.address, address.family),
        headers: { "user-agent": "Pageweft-Docs/0.1", accept: kind === "css" ? "text/css" : "text/html", "accept-encoding": "identity" }
      }, resolve)
      request.on("error", reject)
    })
    if ([301, 302, 303, 307, 308].includes(response.statusCode ?? 0)) {
      response.destroy()
      if (!response.headers.location) throw new Error("网页返回了没有目标地址的重定向。")
      url = publicUrl(new URL(response.headers.location, url).href)
      continue
    }
    const contentType = response.headers["content-type"] ?? ""
    const expectedType = kind === "css" ? /^text\/css\b/i : /^(text\/html|application\/xhtml\+xml)\b/i
    if (response.statusCode !== 200 || !expectedType.test(contentType)) {
      response.destroy()
      throw new Error(`网址返回 HTTP ${response.statusCode}，需要可直接访问的 ${kind.toUpperCase()} 内容。`)
    }
    if (response.headers["content-encoding"] && response.headers["content-encoding"] !== "identity") {
      response.destroy()
      throw new Error("网页忽略了无压缩请求，请改为粘贴 HTML。")
    }
    const chunks: Buffer[] = []
    for await (const chunk of response) {
      chunks.push(Buffer.from(chunk))
    }
    const charset = /charset=["']?([^;\s"']+)/i.exec(contentType)?.[1] ?? "utf-8"
    return { html: new TextDecoder(charset).decode(Buffer.concat(chunks)), url: url.href, contentType }
  }
  throw new Error("网页重定向次数超过限制。")
}
