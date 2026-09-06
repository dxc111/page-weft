export const minimumChromiumMajor = 120

export class UnsupportedBrowserError extends PageweftError {
  constructor(readonly detectedVersion: string) {
    super("BROWSER_UNSUPPORTED", "launch", `需要 Chromium ${minimumChromiumMajor}+，当前环境：${detectedVersion || "未知"}`)
    this.name = "UnsupportedBrowserError"
  }
}

export const assertSupportedChromium = (versionSource: string) => {
  const match = /(?:Headless)?(?:Chrome|Chromium)\/(\d+)/.exec(versionSource)
  const major = match?.[1] ? Number(match[1]) : Number.NaN
  if (!Number.isInteger(major) || major < minimumChromiumMajor) {
    throw new UnsupportedBrowserError(versionSource)
  }
}
import { PageweftError } from "./errors.js"
