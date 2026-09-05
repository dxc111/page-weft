import assert from "node:assert/strict"
import { describe, it } from "node:test"
import { CliUsageError, parseCliOptions } from "../src/cli-options.js"

describe("CLI options", () => {
  it("enables a directory only when --toc is supplied", () => {
    const options = parseCliOptions(["input.html", "--toc"])
    assert.equal(options.mode === "render" && options.toc, true)
    const plain = parseCliOptions(["input.html"])
    assert.equal(plain.mode === "render" && plain.toc, undefined)
  })
  it("requires output and base directory for stdin", () => {
    assert.throws(() => parseCliOptions(["-"]), CliUsageError)
    assert.throws(() => parseCliOptions(["-", "--output", "out.pdf"]), /--base-dir/)
  })

  it("keeps script controls opt-in", () => {
    assert.throws(() => parseCliOptions(["input.html", "--script-ready", "signal"]), /--scripts/)
    const options = parseCliOptions([
      "input.html", "--scripts", "--script-ready", "signal", "--script-timeout", "900"
    ])
    assert.equal(options.mode, "render")
    if (options.mode === "render") {
      assert.equal(options.scripts, true)
      assert.equal(options.scriptReady, "signal")
      assert.equal(options.scriptTimeoutMs, 900)
    }
  })

  it("does not combine a custom config with a built-in policy", () => {
    assert.throws(() => parseCliOptions([
      "input.html", "--scripts", "--config", "policy.mjs", "--error-policy", "continue"
    ]), /不能同时使用/)
  })
})
