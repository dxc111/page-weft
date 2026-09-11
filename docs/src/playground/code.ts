import type { PaginatedViewRequest, RenderOptions } from "../../../src/index.js"

export const integrationCode = (request: PaginatedViewRequest, target: "browser" | "node", prepareSource?: (source: Document) => void, renderOptions: Omit<RenderOptions, "signal"> = {}) => {
  const { source, ...layout } = request
  const content = target === 'node' && prepareSource ? `${source}<script>(${prepareSource.toString()})(document)</script>` : source
  const options = JSON.stringify({ ...layout, [target === "browser" ? "source" : "html"]: content }, null, 2)
  const { failurePolicy, ...runtime } = renderOptions
  const execution = JSON.stringify({ timeoutMs: 30_000, ...runtime,
    ...(target === 'node' && prepareSource ? { scripts: { ...runtime.scripts, enabled: true } } : {}) }, null, 2)
  const executionCode = failurePolicy ? execution.replace(/\n}$/, () => `,\n  failurePolicy: ${failurePolicy.toString()}\n}`) : execution
  const browserOptions = runtime.scripts?.enabled ? 'renderOptions' : executionCode
  if (target === "node") return `import { writeFile } from "node:fs/promises"
import { renderPdf } from "pageweft/node"

const output = await renderPdf(${options}, ${renderOptions.baseUrl ? executionCode : executionCode.replace('{', '{\n  baseDirectory: process.cwd(),')})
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
  ${runtime.scripts?.enabled ? `const renderOptions = ${executionCode}
  // 使用宿主当前的 CSP nonce，只授权隔离文档中的输入脚本。
  const nonce = document.querySelector("script[nonce]")?.nonce
  if (nonce && !renderOptions.scripts.nonce) renderOptions.scripts.nonce = nonce
  ` : ''}${prepareSource ? `const source = new DOMParser().parseFromString(input.source, "text/html")
  const draw = ${prepareSource.toString()}
  draw(source)
  const result = await view.render({ ...input, source: source.documentElement }, ${browserOptions})` : `const result = await view.render(input, ${browserOptions})`}
  console.log(result.pageCount, result.report)
} catch (error) {
  if (error instanceof PageweftError) console.error(error.code, error.message)
  else throw error
}
// 在组件卸载时调用 view.destroy()，释放预览资源。
`
}
