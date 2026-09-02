import assert from "node:assert/strict"
import { describe, it } from "node:test"
import {
  assertSupportedChromium,
  UnsupportedBrowserError
} from "../src/browser-support.js"

describe("Chromium support boundary", () => {
  it("accepts Chromium 120 and newer", () => {
    assert.doesNotThrow(() => assertSupportedChromium("Chrome/120.0.0.0"))
    assert.doesNotThrow(() => assertSupportedChromium("HeadlessChrome/151.0.0.0"))
  })

  it("rejects older Chromium and non-Chromium engines", () => {
    assert.throws(() => assertSupportedChromium("Chrome/119.0.0.0"), UnsupportedBrowserError)
    assert.throws(() => assertSupportedChromium("Version/18.0 Safari/605.1.15"), UnsupportedBrowserError)
  })
})
