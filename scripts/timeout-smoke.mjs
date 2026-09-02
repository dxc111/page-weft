import assert from "node:assert/strict"
import { render } from "./render.mjs"

const request = (html, css = "body{font:14px sans-serif}") => ({
  html,
  css,
  format: "A4",
  landscape: false,
  printBackground: true,
  marginMm: 12,
  oversizeMode: "scale"
})

const sections = Array.from(
  { length: 2_000 },
  (_, index) => `<section><h2>${index}</h2><p>timeout cancellation</p></section>`
).join("")

const startedAt = performance.now()
await assert.rejects(render(
  request(sections, "section{height:250mm;break-after:page}"),
  { signal: AbortSignal.timeout(2_000) }
))
const elapsedMs = performance.now() - startedAt
assert.ok(elapsedMs < 5_000, `timeout cancellation took ${elapsedMs.toFixed(1)}ms`)

const recovered = await render(request("<p>new headless render recovered</p>"))
assert.equal(new TextDecoder().decode(recovered.bytes.slice(0, 4)), "%PDF")
console.log(JSON.stringify({ timeoutMs: Number(elapsedMs.toFixed(1)), recovered: true }, null, 2))
