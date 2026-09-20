import { PageweftError } from "../../errors.js"
import type { LayoutElement } from "./layout-element.js"

export type ExtensionInput = Readonly<{ html: string; css: string }>
export type ExtensionEvent = Readonly<Record<string, unknown> & { type: string }>
export type ContentFlow = Readonly<{
  /** Number of ordered, indivisible content units. */
  length: number
  slice: (start: number, end: number) => LayoutElement
}>
export type ContentFlowContext = Readonly<{
  source: LayoutElement
  available: DOMRectReadOnly
  /** Reuse the standard text/object flow for a descendant of source. */
  createFlow: (source: LayoutElement) => ContentFlow
}>
export type FragmentContext = Readonly<{
  /** Immutable input. Extensions may only change the candidate fragment. */
  source: LayoutElement
  fragment: LayoutElement
  container: HTMLElement
  page: number
  /** Refresh geometry and attachment reservations after changing the candidate. */
  measure: () => Readonly<{ available: DOMRectReadOnly; bounds: DOMRectReadOnly }>
}>

export type PaginationExtension = Readonly<{
  id: string
  apiVersion: 1
  transformInput?: (input: ExtensionInput) => ExtensionInput | Promise<ExtensionInput>
  observe?: (event: ExtensionEvent) => void | Promise<void>
  prepareFragment?: (context: FragmentContext) => void
  acceptFragment?: (context: FragmentContext) => boolean
  createContentFlow?: (context: ContentFlowContext) => ContentFlow | undefined
}>

export type ExtensionHost = Readonly<{
  hasContentFlowHooks: boolean
  hasFragmentHooks: boolean
  transformInput: (input: ExtensionInput) => Promise<ExtensionInput>
  observe: (event: ExtensionEvent) => Promise<void>
  prepareFragment: (context: FragmentContext) => void
  acceptFragment: (context: FragmentContext) => boolean
  createContentFlow: (context: ContentFlowContext) => ContentFlow | undefined
}>

export const isPaginationExtension = (value: unknown): value is PaginationExtension => {
  if (!value || typeof value !== "object" || !("id" in value) || typeof value.id !== "string" ||
    !value.id.trim() || !("apiVersion" in value) || value.apiVersion !== 1) return false
  return ["transformInput", "observe", "prepareFragment", "acceptFragment", "createContentFlow"].every(key =>
    !(key in value) || typeof (value as Record<string, unknown>)[key] === "function")
}

const assertExtension = (extension: PaginationExtension) => {
  if (!isPaginationExtension(extension)) {
    throw new Error("分页扩展必须声明字符串 id 与 apiVersion: 1")
  }
  return extension
}

const assertInput = (input: ExtensionInput, extension: PaginationExtension) => {
  if (!input || typeof input.html !== "string" || typeof input.css !== "string") {
    throw new Error(`扩展 ${extension.id} 返回了无效输入`)
  }
  return { html: input.html, css: input.css }
}

const frozenCopy = <T>(value: T): T => {
  const copy = structuredClone(value)
  const freeze = (item: unknown): void => {
    if (!item || typeof item !== "object" || Object.isFrozen(item)) return
    Object.values(item).forEach((child) => freeze(child))
    Object.freeze(item)
  }
  freeze(copy)
  return copy
}

export const createExtensionHost = (
  extensions: ReadonlyArray<PaginationExtension> = [],
  onObserverError: (extension: PaginationExtension, error: unknown) => void = () => undefined
): ExtensionHost => {
  const active = extensions.map(assertExtension)
  return {
    hasContentFlowHooks: active.some(extension => extension.createContentFlow),
    createContentFlow(context) {
      for (const extension of active) {
        const flow = extension.createContentFlow?.(Object.freeze(context))
        if (flow === undefined) continue
        if (!flow || !Number.isSafeInteger(flow.length) || flow.length < 1 || typeof flow.slice !== "function") {
          throw new PageweftError("POLICY_FAILED", "layout", `扩展 ${extension.id} 返回了无效内容流`)
        }
        return flow
      }
      return undefined
    },
    hasFragmentHooks: active.some(extension => extension.prepareFragment || extension.acceptFragment),
    prepareFragment(context) {
      for (const extension of active) {
        if (extension.prepareFragment?.(Object.freeze(context)) !== undefined) {
          throw new PageweftError("POLICY_FAILED", "layout", `扩展 ${extension.id} 的 prepareFragment 必须同步完成且不返回值`)
        }
      }
    },

    acceptFragment(context) {
      for (const extension of active) {
        if (!extension.acceptFragment) continue
        const result = extension.acceptFragment(Object.freeze(context))
        if (typeof result !== "boolean") throw new PageweftError("POLICY_FAILED", "layout", `扩展 ${extension.id} 的 acceptFragment 必须同步返回 boolean`)
        if (!result) return false
      }
      return true
    },

    async transformInput(input) {
      let current = { html: input.html, css: input.css }
      for (const extension of active) {
        if (typeof extension.transformInput === "function") {
          current = assertInput(await extension.transformInput(Object.freeze({ ...current })), extension)
        }
      }
      return current
    },

    async observe(event) {
      const snapshot = frozenCopy(event)
      await Promise.all(active.map(async (extension) => {
        if (typeof extension.observe !== "function") return
        try {
          await extension.observe(snapshot)
        } catch (error) {
          onObserverError(extension, error)
        }
      }))
    }
  }
}
