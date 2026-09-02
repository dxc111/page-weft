import { constants } from "node:fs"
import { access } from "node:fs/promises"

const candidates = [
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/Applications/Chromium.app/Contents/MacOS/Chromium",
  "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
  "/usr/bin/chromium-browser"
]

export const chromiumExecutable = async () => {
  for (const candidate of process.env.CHROMIUM_EXECUTABLE_PATH
    ? [process.env.CHROMIUM_EXECUTABLE_PATH]
    : candidates) {
    try {
      await access(candidate, constants.X_OK)
      return candidate
    } catch {
      // Continue with the next known browser.
    }
  }
  throw new Error("未找到 Chrome/Chromium；请设置 CHROMIUM_EXECUTABLE_PATH")
}
