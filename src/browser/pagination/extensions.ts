export type ExtensionInput = Readonly<{ html: string; css: string }>
export type ExtensionEvent = Readonly<Record<string, unknown> & { type: string }>

export type PaginationExtension = Readonly<{
  id: string
  apiVersion: 1
  transformInput?: (input: ExtensionInput) => ExtensionInput | Promise<ExtensionInput>
  observe?: (event: ExtensionEvent) => void | Promise<void>
}>

export type ExtensionHost = Readonly<{
  transformInput: (input: ExtensionInput) => Promise<ExtensionInput>
  observe: (event: ExtensionEvent) => Promise<void>
}>

const assertExtension = (extension: PaginationExtension) => {
  if (!extension || extension.apiVersion !== 1 || typeof extension.id !== "string") {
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
