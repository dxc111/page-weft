import assert from "node:assert/strict"
import { spawn } from "node:child_process"

const port = 42731
const baseUrl = `http://127.0.0.1:${port}`
const child = spawn(process.execPath, ["dist/src/server.js"], {
  cwd: process.cwd(),
  env: { ...process.env, PORT: String(port), RENDER_TIMEOUT_MS: "2000" },
  stdio: ["ignore", "pipe", "pipe"]
})
let logs = ""
child.stdout.on("data", (chunk) => { logs += chunk })
child.stderr.on("data", (chunk) => { logs += chunk })

const request = (html, css = "body{font:14px sans-serif}") => ({
  html,
  css,
  format: "A4",
  landscape: false,
  printBackground: true,
  marginMm: 12,
  oversizeMode: "scale"
})

const post = (body) => fetch(`${baseUrl}/api/render`, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify(body)
})

try {
  const deadline = Date.now() + 12_000
  while (Date.now() < deadline) {
    try {
      if ((await fetch(`${baseUrl}/health`)).ok) break
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 50))
  }

  const warmed = await post(request("<p>browser warmup</p>"))
  if (!warmed.ok) throw new Error(await warmed.text())
  await warmed.arrayBuffer()

  const sections = Array.from(
    { length: 2_000 },
    (_, index) => `<section><h2>${index}</h2><p>timeout cancellation</p></section>`
  ).join("")
  const startedAt = performance.now()
  const timedOut = await post(request(sections, "section{height:250mm;break-after:page}"))
  const elapsedMs = performance.now() - startedAt
  const timeoutBody = await timedOut.text()
  assert.equal(timedOut.status, 504, timeoutBody)
  assert.ok(elapsedMs < 3_500, `timeout response took ${elapsedMs.toFixed(1)}ms`)

  const recovered = await post(request("<p>browser target recovered</p>"))
  if (!recovered.ok) throw new Error(await recovered.text())
  assert.equal(new TextDecoder().decode(new Uint8Array(await recovered.arrayBuffer()).slice(0, 4)), "%PDF")
  console.log(JSON.stringify({ timeoutMs: Number(elapsedMs.toFixed(1)), recovered: true }, null, 2))
} finally {
  child.kill("SIGTERM")
  await Promise.race([
    new Promise((resolve) => child.once("exit", resolve)),
    new Promise((resolve) => setTimeout(resolve, 3_000))
  ])
  if (child.exitCode === null) child.kill("SIGKILL")
  if (process.exitCode) console.error(logs)
}
