import { oversizeModes, paperFormats, type OversizeMode, type PaperFormat } from "./render-model.js"

export class CliUsageError extends Error {}

export type CliOptions = Readonly<{
  mode: "render"
  input: string
  output?: string
  cssPath?: string
  reportPath?: string
  baseDirectory?: string
  executablePath?: string
  format: PaperFormat
  landscape: boolean
  printBackground: boolean
  marginMm: number
  oversizeMode: OversizeMode
  allowRemoteResources: boolean
  force: boolean
  scripts: boolean
  toc?: boolean
  scriptReady: "load" | "signal"
  scriptTimeoutMs: number
  errorPolicy: "abort" | "continue" | "skip"
  configPath?: string
}> | Readonly<{ mode: "help" }> | Readonly<{ mode: "version" }>

const valueAfter = (arguments_: ReadonlyArray<string>, index: number, option: string) => {
  const value = arguments_[index + 1]
  if (!value) throw new CliUsageError(`${option} 需要参数值`)
  return value
}

const paperFormat = (value: string): PaperFormat => {
  if (paperFormats.includes(value as PaperFormat)) return value as PaperFormat
  throw new CliUsageError(`不支持的纸张：${value}`)
}

const oversizeMode = (value: string): OversizeMode => {
  if (oversizeModes.includes(value as OversizeMode)) return value as OversizeMode
  throw new CliUsageError(`不支持的超高元素策略：${value}`)
}

const margin = (value: string) => {
  const parsed = Number(value)
  if (!Number.isFinite(parsed) || parsed < 0 || parsed > 50) {
    throw new CliUsageError("--margin 必须在 0–50 mm 之间")
  }
  return parsed
}

export const parseCliOptions = (arguments_: ReadonlyArray<string>): CliOptions => {
  let input: string | undefined
  let output: string | undefined
  let cssPath: string | undefined
  let reportPath: string | undefined
  let baseDirectory: string | undefined
  let executablePath: string | undefined
  let format: PaperFormat = "A4"
  let landscape = false
  let printBackground = true
  let marginMm = 14
  let selectedOversizeMode: OversizeMode = "scale"
  let allowRemoteResources = false
  let force = false
  let scripts = false
  let toc = false
  let scriptReady: "load" | "signal" = "load"
  let scriptTimeoutMs = 5_000
  let errorPolicy: "abort" | "continue" | "skip" = "abort"
  let configPath: string | undefined

  for (let index = 0; index < arguments_.length; index += 1) {
    const argument = arguments_[index]!
    if (argument === "-h" || argument === "--help") return { mode: "help" }
    if (argument === "-v" || argument === "--version") return { mode: "version" }
    if (argument === "-o" || argument === "--output") {
      output = valueAfter(arguments_, index++, argument)
    } else if (argument === "--css") {
      cssPath = valueAfter(arguments_, index++, argument)
    } else if (argument === "--report") {
      reportPath = valueAfter(arguments_, index++, argument)
    } else if (argument === "--base-dir") {
      baseDirectory = valueAfter(arguments_, index++, argument)
    } else if (argument === "--executable-path") {
      executablePath = valueAfter(arguments_, index++, argument)
    } else if (argument === "--config") {
      configPath = valueAfter(arguments_, index++, argument)
    } else if (argument === "--script-ready") {
      const value = valueAfter(arguments_, index++, argument)
      if (value !== "load" && value !== "signal") throw new CliUsageError("--script-ready 必须是 load 或 signal")
      scriptReady = value
    } else if (argument === "--script-timeout") {
      const value = Number(valueAfter(arguments_, index++, argument))
      if (!Number.isInteger(value) || value < 1 || value > 120_000) {
        throw new CliUsageError("--script-timeout 必须在 1–120000 ms 之间")
      }
      scriptTimeoutMs = value
    } else if (argument === "--error-policy") {
      const value = valueAfter(arguments_, index++, argument)
      if (value !== "abort" && value !== "continue" && value !== "skip") {
        throw new CliUsageError("--error-policy 必须是 abort、continue 或 skip")
      }
      errorPolicy = value
    } else if (argument === "--format") {
      format = paperFormat(valueAfter(arguments_, index++, argument))
    } else if (argument === "--margin") {
      marginMm = margin(valueAfter(arguments_, index++, argument))
    } else if (argument === "--oversize") {
      selectedOversizeMode = oversizeMode(valueAfter(arguments_, index++, argument))
    } else if (argument === "--landscape") {
      landscape = true
    } else if (argument === "--no-background") {
      printBackground = false
    } else if (argument === "--allow-remote") {
      allowRemoteResources = true
    } else if (argument === "--force") {
      force = true
    } else if (argument === "--scripts") {
      scripts = true
    } else if (argument === "--toc") {
      toc = true
    } else if (argument.startsWith("-")) {
      if (argument !== "-") throw new CliUsageError(`未知选项：${argument}`)
      if (input) throw new CliUsageError("只能提供一个 HTML 输入")
      input = argument
    } else {
      if (input) throw new CliUsageError("只能提供一个 HTML 输入")
      input = argument
    }
  }

  if (!input) throw new CliUsageError("请提供 HTML 文件路径或使用 - 读取 stdin")
  if (input === "-" && !output) throw new CliUsageError("stdin 输入必须显式指定 --output")
  if (input === "-" && !baseDirectory) throw new CliUsageError("stdin 输入必须显式指定 --base-dir")
  if (!scripts && (configPath || errorPolicy !== "abort" || scriptReady !== "load" || scriptTimeoutMs !== 5_000)) {
    throw new CliUsageError("脚本配置必须与 --scripts 一起使用")
  }
  if (configPath && errorPolicy !== "abort") {
    throw new CliUsageError("--config 与 --error-policy 不能同时使用")
  }
  return {
    mode: "render",
    input,
    format,
    landscape,
    printBackground,
    marginMm,
    oversizeMode: selectedOversizeMode,
    allowRemoteResources,
    force,
    scripts,
    ...(toc ? { toc: true } : {}),
    scriptReady,
    scriptTimeoutMs,
    errorPolicy,
    ...(output ? { output } : {}),
    ...(cssPath ? { cssPath } : {}),
    ...(reportPath ? { reportPath } : {}),
    ...(baseDirectory ? { baseDirectory } : {}),
    ...(executablePath ? { executablePath } : {}),
    ...(configPath ? { configPath } : {})
  }
}
