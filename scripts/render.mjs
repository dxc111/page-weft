import path from "node:path"
import { renderPdf } from "../dist/node.js"

export const render = (request, options = {}) => renderPdf(request, {
  baseDirectory: process.cwd(),
  ...(process.env.CHROMIUM_EXECUTABLE_PATH
    ? { executablePath: path.resolve(process.env.CHROMIUM_EXECUTABLE_PATH) }
    : {}),
  ...options
})
