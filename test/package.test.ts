import assert from "node:assert/strict"
import { readFile } from "node:fs/promises"
import { describe, it } from "node:test"

type PackageManifest = {
  readonly private?: boolean
  readonly bin?: Readonly<Record<string, string>>
  readonly exports?: Readonly<Record<string, unknown>>
  readonly files?: ReadonlyArray<string>
}

const manifest = JSON.parse(await readFile("package.json", "utf8")) as PackageManifest

describe("published package interface", () => {
  it("declares an executable, a library entry, and an allowlisted payload", () => {
    assert.equal(manifest.private, false)
    assert.equal(manifest.bin?.["pageweft"], "./dist/cli.js")
    assert.ok(manifest.exports?.["."], "missing root library export")
    assert.ok(manifest.exports?.["./browser"], "missing explicit browser export")
    assert.ok(manifest.exports?.["./node"], "missing Node library export")
    assert.ok(manifest.exports?.["./pdf"], "missing standalone PDF completion export")
    assert.deepEqual(manifest.files, ["dist", "README.md", "LICENSE"])
  })
})
