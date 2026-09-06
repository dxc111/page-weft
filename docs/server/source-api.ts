import type { IncomingMessage, ServerResponse } from "node:http"
import { fetchSource } from "./fetch-source.js"

let active = 0
export const sourceApi = async (request: IncomingMessage, response: ServerResponse) => {
  const query = new URL(request.url ?? "/", "http://docs.local")
  if (!query.pathname.endsWith("/api/source")) return false
  response.setHeader("Content-Type", "application/json; charset=utf-8")
  response.setHeader("Cache-Control", "no-store")
  const send = (status: number, value: unknown) => { response.statusCode = status; response.end(JSON.stringify(value)) }
  if (request.method !== "GET") { send(405, { error: "只支持 GET 请求。" }); return true }
  const url = query.searchParams.get("url")
  if (!url || url.length > 2048) { send(400, { error: "请输入有效网址，最长 2048 字符。" }); return true }
  if (active >= 4) { send(429, { error: "当前网页加载请求较多，请稍后重试。" }); return true }
  active++
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 15_000)
  response.on("close", () => { if (!response.writableFinished) controller.abort() })
  try {
    const result = await fetchSource(url, controller.signal, query.searchParams.get("kind") === "css" ? "css" : "html")
    send(200, result)
  } catch (error) {
    send(controller.signal.aborted ? 504 : 400, { error: controller.signal.aborted ? "网页加载超时，请重试或粘贴 HTML。" : error instanceof Error ? error.message : "网页加载失败。" })
  } finally { active--; clearTimeout(timer) }
  return true
}
