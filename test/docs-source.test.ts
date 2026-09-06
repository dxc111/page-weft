import assert from "node:assert/strict"
import { it } from "node:test"
import https from "node:https"
import { createServer } from "node:http"
import sourceHandler from "../api/source.js"
import { Readable } from "node:stream"
import { EventEmitter } from "node:events"
import { isPublicAddress, publicUrl, resolvePublicHost } from "../docs/server/public-url.js"
import { fetchSource } from "../docs/server/fetch-source.js"

it("serves the Vercel source endpoint with the same validation and public-network boundary", async () => {
  const server = createServer((request, response) => { void sourceHandler(request, response) })
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
  try {
    const address = server.address()
    assert.ok(address && typeof address !== "string")
    const origin = `http://127.0.0.1:${address.port}`
    for (const [pathname, method, status] of [
      ["/api/source", "GET", 400], ["/api/source?url=http://127.0.0.1", "GET", 400],
      ["/api/source?url=https://example.com", "POST", 405]
    ] as const) {
      const response = await fetch(origin + pathname, { method })
      assert.equal(response.status, status)
      assert.equal(response.headers.get("cache-control"), "no-store")
      assert.equal(typeof (await response.json()).error, "string")
    }
  } finally { await new Promise<void>((resolve) => server.close(() => resolve())) }
})

it("restricts URL import to public standard-port HTTP destinations", async () => {
  for (const address of ["127.0.0.1", "10.0.0.2", "169.254.169.254", "100.64.0.1", "192.168.1.1", "172.31.1.1", "198.18.0.1", "0.0.0.0", "::1", "::ffff:127.0.0.1", "fc00::1", "fe80::1", "2001:db8::1", "2002:7f00:1::"]) {
    assert.equal(isPublicAddress(address), false, address)
  }
  for (const address of ["1.1.1.1", "8.8.8.8", "2606:4700:4700::1111"]) assert.equal(isPublicAddress(address), true, address)
  for (const url of ["file:///etc/passwd", "ftp://example.com", "https://user:pass@example.com", "http://example.com:8080"]) assert.throws(() => publicUrl(url))
  for (const url of ["http://127.1", "http://2130706433", "http://[::ffff:127.0.0.1]"]) {
    await assert.rejects(resolvePublicHost(publicUrl(url)), /公网/)
  }
  assert.equal(publicUrl("https://example.com/#section").href, "https://example.com/")
  await assert.rejects(resolvePublicHost(publicUrl("https://example.com"), AbortSignal.abort(new Error("cancelled"))), /cancelled/)
})

it("validates DoH answers before pinning an address", async (context) => {
  const previous = process.env.PAGEWEFT_DOCS_DNS
  process.env.PAGEWEFT_DOCS_DNS = "cloudflare"
  context.after(() => { if (previous === undefined) delete process.env.PAGEWEFT_DOCS_DNS; else process.env.PAGEWEFT_DOCS_DNS = previous })
  let address = "1.1.1.1"
  context.mock.method(globalThis, "fetch", async (endpoint: URL) => {
    assert.equal(endpoint.origin, "https://cloudflare-dns.com")
    assert.equal(endpoint.searchParams.get("name"), "example.com")
    return Response.json({ Status: 0, Answer: [{ type: 1, data: address }] })
  })
  assert.deepEqual(await resolvePublicHost(publicUrl("https://example.com")), { address, family: 4 })
  address = "127.0.0.1"
  await assert.rejects(resolvePublicHost(publicUrl("https://example.com")), /公网/)
})

it("downloads complete HTML and CSS above the former byte limits", async (context) => {
  let body = ""
  let contentType = ""
  context.mock.method(https, "get", (_url: URL, _options: unknown, callback: (response: Readable) => void) => {
    callback(Object.assign(Readable.from([Buffer.from(body)]), { statusCode: 200, headers: { "content-type": contentType } }))
    return new EventEmitter()
  })
  for (const [kind, size] of [["html", 1_500_001], ["css", 500_001]] as const) {
    body = "x".repeat(size)
    contentType = `text/${kind}`
    const result = await fetchSource("https://1.1.1.1/", AbortSignal.timeout(1000), kind)
    assert.equal(result.html, body)
  }
})
