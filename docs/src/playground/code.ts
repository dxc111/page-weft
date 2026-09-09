import type { PaginatedViewRequest } from "../../../src/index.js"

export const integrationCode = (request: PaginatedViewRequest, target: "browser" | "node", prepareSource?: (source: Document) => void) => {
  const { source, ...layout } = request
  const content = target === 'node' && prepareSource ? `${source}<script>(${prepareSource.toString()})(document)</script>` : source
  const options = JSON.stringify({ ...layout, [target === "browser" ? "source" : "html"]: content }, null, 2)
  if (target === "node") return `import { writeFile } from "node:fs/promises"
import { renderPdf } from "pageweft/node"

const output = await renderPdf(${options}, {
  baseDirectory: process.cwd(),
  timeoutMs: 30_000${prepareSource ? ',\n  scripts: { enabled: true }' : ''}
})
await writeFile("document.pdf", output.bytes)
console.log(output.report)
`
  return `import { PaginatedView, PageweftError } from "pageweft/browser"

// 宿主页面先提供 <div id="preview"></div>
const container = document.querySelector("#preview")
if (!container) throw new Error("缺少 #preview 容器")
const view = new PaginatedView(container)
try {
  const input = ${options}
  ${prepareSource ? `const source = new DOMParser().parseFromString(input.source, "text/html")
  const draw = ${prepareSource.toString()}
  draw(source)
  const result = await view.render({ ...input, source: source.documentElement }, { timeoutMs: 30_000 })` : 'const result = await view.render(input, { timeoutMs: 30_000 })'}
  console.log(result.pageCount, result.report)
} catch (error) {
  if (error instanceof PageweftError) console.error(error.code, error.message)
  else throw error
}
// 在组件卸载时调用 view.destroy()，释放预览资源。
`
}
