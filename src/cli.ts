#!/usr/bin/env node
import { constants } from "node:fs"
import { access, readFile, stat, writeFile } from "node:fs/promises"
import path from "node:path"
import { pathToFileURL } from "node:url"
import { FailurePolicyError, type FailurePolicy } from "./browser/failure-policy.js"
import { SourcePreparationError } from "./browser/source-preparation.js"
import { CliUsageError, parseCliOptions, type CliOptions } from "./cli-options.js"
import { InputError, parseRenderRequest } from "./contract.js"
import { renderPdf } from "./headless/render-pdf.js"

const help = `Pageweft

使用本机 Chrome/Chromium 将 HTML 直接导出为 PDF。

用法：
  pageweft <input.html> [options]
  pageweft - --base-dir <目录> --output <文件|-> [options]

选项：
  -o, --output <文件|->       输出路径；- 表示 stdout
  --css <文件>                附加 CSS 文件
  --report <文件>             写入 JSON 分页报告
  --base-dir <目录>           stdin 和相对资源的根目录
  --format <纸张>             A4、A5、Letter 或 Legal
  --margin <mm>               页边距，默认 14
  --landscape                 横向页面
  --no-background             不打印背景
  --oversize <策略>           scale、overflow 或 error
  --toc                       生成目录、目标页码和 PDF 书签
  --allow-remote              允许 HTTP(S) 子资源
  --scripts                   在隔离页面执行输入脚本并生成稳定快照
  --script-ready <方式>       load 或 signal，默认 load
  --script-timeout <ms>       脚本准备超时，默认 5000
  --error-policy <策略>       abort、continue 或 skip，默认 abort
  --config <文件>             显式加载导出 failurePolicy 的本地 ESM
  --executable-path <文件>    Chrome/Chromium 路径
  --force                     允许覆盖已有输出
  -h, --help                  显示帮助
  -v, --version               显示版本
`

const packageVersion = async () => {
  const manifest = JSON.parse(await readFile(new URL("../package.json", import.meta.url), "utf8")) as {
    version?: unknown
  }
  if (typeof manifest.version !== "string") throw new CliUsageError("package.json 缺少版本号")
  return manifest.version
}

const defaultOutput = (input: string) => {
  const parsed = path.parse(path.resolve(input))
  return path.join(parsed.dir, `${parsed.name}.pdf`)
}

const ensureWritable = async (target: string, force: boolean) => {
  if (force) return
  try {
    await access(target, constants.F_OK)
    throw new CliUsageError(`输出文件已存在：${target}；使用 --force 覆盖`)
  } catch (error) {
    if (error instanceof CliUsageError) throw error
    const code = (error as NodeJS.ErrnoException).code
    if (code !== "ENOENT") throw error
  }
}

const readStdin = async () => {
  const chunks: Buffer[] = []
  for await (const chunk of process.stdin) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
  return Buffer.concat(chunks).toString("utf8")
}

const readTextFile = async (file: string, label: string) => {
  try {
    return await readFile(file, "utf8")
  } catch (error) {
    throw new CliUsageError(`无法读取${label}：${file}（${error instanceof Error ? error.message : String(error)}）`)
  }
}

const readInput = async (options: Extract<CliOptions, { mode: "render" }>) => {
  const html = options.input === "-" ? await readStdin() : await readTextFile(options.input, " HTML")
  const css = options.cssPath ? await readTextFile(options.cssPath, " CSS") : ""
  return parseRenderRequest({
    html,
    css,
    format: options.format,
    landscape: options.landscape,
    printBackground: options.printBackground,
    marginMm: options.marginMm,
    oversizeMode: options.oversizeMode,
    ...(options.toc ? { toc: true } : {})
  })
}

const writeOutput = async (target: string, bytes: Uint8Array, force: boolean) => {
  if (target === "-") {
    await new Promise<void>((resolve, reject) => {
      process.stdout.write(Buffer.from(bytes), (error) => error ? reject(error) : resolve())
    })
    return
  }
  await ensureWritable(target, force)
  await writeFile(target, bytes, { flag: force ? "w" : "wx" })
}

const loadFailurePolicy = async (
  options: Extract<CliOptions, { mode: "render" }>
): Promise<FailurePolicy | undefined> => {
  if (!options.scripts) return undefined
  if (!options.configPath) return (failure) => {
    if (options.errorPolicy === "continue") return { action: "continue" }
    if (options.errorPolicy === "skip" && failure.sourceRef) return { action: "skip" }
    return { action: "abort" }
  }
  const configPath = path.resolve(options.configPath)
  let config: { failurePolicy?: unknown }
  try {
    config = await import(pathToFileURL(configPath).href) as { failurePolicy?: unknown }
  } catch (error) {
    throw new CliUsageError(`无法加载配置：${configPath}（${error instanceof Error ? error.message : String(error)}）`)
  }
  if (typeof config.failurePolicy !== "function") {
    throw new CliUsageError(`${configPath} 必须导出 failurePolicy 函数`)
  }
  return config.failurePolicy as FailurePolicy
}

const render = async (options: Extract<CliOptions, { mode: "render" }>) => {
  const outputPath = options.output ?? defaultOutput(options.input)
  if (outputPath !== "-") await ensureWritable(outputPath, options.force)
  if (options.reportPath) {
    if (outputPath !== "-" && path.resolve(outputPath) === path.resolve(options.reportPath)) {
      throw new CliUsageError("PDF 输出和 JSON 报告不能写入同一文件")
    }
    await ensureWritable(options.reportPath, options.force)
  }
  const request = await readInput(options)
  const baseDirectory = path.resolve(options.baseDirectory ?? path.dirname(options.input))
  try {
    if (!(await stat(baseDirectory)).isDirectory()) throw new Error("不是目录")
  } catch (error) {
    throw new CliUsageError(`资源根目录不可用：${baseDirectory}（${error instanceof Error ? error.message : String(error)}）`)
  }
  const failurePolicy = await loadFailurePolicy(options)
  let lastProgressAt = -Infinity
  const output = await renderPdf(request, {
    onEvent(event) {
      if (event.type === "stage") {
        process.stderr.write(`${{ prepare: "正在准备内容…", layout: "正在排版…", export: "正在生成 PDF…" }[event.stage]}\n`)
      } else if (event.type === "progress" && event.currentPage > 0 && performance.now() - lastProgressAt >= 1000) {
        lastProgressAt = performance.now()
        process.stderr.write(`正在排版 · 第 ${event.pass} 轮 · 第 ${event.currentPage} 页\n`)
      } else if (event.type === "issue") {
        const action = { pending: "等待处理", continue: "继续处理", keep: "保留内容", skip: "跳过内容", replace: "替换内容", abort: "停止处理" }[event.issue.action]
        process.stderr.write(`提示 · ${event.issue.message} · ${action}\n`)
      }
    },
    allowRemoteResources: options.allowRemoteResources,
    baseDirectory,
    ...(options.scripts ? {
      scripts: {
        enabled: true,
        ready: options.scriptReady,
        timeoutMs: options.scriptTimeoutMs
      }
    } : {}),
    ...(failurePolicy ? { failurePolicy } : {}),
    ...(options.executablePath ? { executablePath: options.executablePath } : {})
  })
  process.stderr.write(outputPath === "-" ? "正在输出 PDF…\n" : "正在保存 PDF…\n")
  await writeOutput(outputPath, output.bytes, options.force)
  if (options.reportPath) {
    await writeFile(options.reportPath, `${JSON.stringify(output.report, null, 2)}\n`, { flag: options.force ? "w" : "wx" })
  }
  const warnings = output.report.diagnostics.warningCount
  process.stderr.write(`完成 · ${output.report.pageCount} 页 · ${output.bytes.byteLength} bytes${warnings ? ` · ${warnings} 条提示，请检查内容` : ""}\n`)
}

const main = async () => {
  const options = parseCliOptions(process.argv.slice(2))
  if (options.mode === "help") return void process.stdout.write(help)
  if (options.mode === "version") return void process.stdout.write(`${await packageVersion()}\n`)
  await render(options)
}

void main().catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`)
  if (error instanceof SourcePreparationError || error instanceof FailurePolicyError) {
    process.exitCode = 2
  } else if (error instanceof CliUsageError || error instanceof InputError) {
    process.exitCode = 1
  } else {
    process.exitCode = 3
  }
})
