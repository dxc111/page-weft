import assert from "node:assert/strict"
import { readFile } from "node:fs/promises"
import { createServer } from "node:http"
import { it } from "node:test"
import index from "../api/index.js"

it("serves Vercel HTML with a fresh matching CSP nonce and no shared caching", async () => {
  const config = JSON.parse(await readFile("vercel.json", "utf8"))
  // Vercel checks existing static files before high-level rewrites.
  assert.equal(config.rewrites, undefined)
  for (const source of ["/", "/index.html"]) {
    const route = config.routes.find((rule: { src: string; continue?: boolean }) => !rule.continue && new RegExp(rule.src).test(source))
    assert.equal(route?.dest, "/api/index")
  }
  assert.equal(config.functions["api/index.ts"].includeFiles, "docs/dist/public/index.html")
  assert.ok(config.routes.every((rule: { headers?: Record<string, string> }) => !Object.keys(rule.headers ?? {}).some(key => key.toLowerCase() === "content-security-policy")))
  const server = createServer(index)
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve))
  const address = server.address()
  assert.ok(address && typeof address !== "string")
  const url = `http://127.0.0.1:${address.port}`
  try {
    const first = await fetch(url)
    assert.equal(first.status, 200)
    const html = await first.text()
    const nonce = html.match(/<script nonce="([^"]+)"/)?.[1]
    assert.ok(nonce)
    assert.ok(first.headers.get("content-security-policy")!.includes(`'nonce-${nonce}'`))
    assert.doesNotMatch(first.headers.get("content-security-policy")!.split(";").find(part => part.includes("script-src"))!, /unsafe-inline/)
    assert.equal(first.headers.get("cache-control"), "no-store")
    assert.equal(Number(first.headers.get("content-length")), Buffer.byteLength(html))
    const second = await fetch(`${url}/index.html`)
    assert.notEqual((await second.text()).match(/<script nonce="([^"]+)"/)?.[1], nonce)
    const head = await fetch(url, { method: "HEAD" })
    assert.equal(head.status, 200)
    assert.equal(await head.text(), "")
    assert.ok(head.headers.get("content-security-policy")!.includes("'nonce-"))
    const rejected = await fetch(url, { method: "POST" })
    assert.equal(rejected.status, 405)
    assert.equal(rejected.headers.get("allow"), "GET, HEAD")
  } finally { await new Promise<void>(resolve => server.close(() => resolve())) }
})
