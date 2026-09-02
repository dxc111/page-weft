import assert from "node:assert/strict"
import { describe, it } from "node:test"

describe("browser public interface naming", () => {
  it("exports PaginatedView without colliding with Electron BrowserView", async () => {
    const library = await import("../src/index.js") as Record<string, unknown>
    assert.equal(typeof library.PaginatedView, "function")
    assert.equal("BrowserView" in library, false)
  })
})
