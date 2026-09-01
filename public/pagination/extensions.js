const assertExtension = (extension) => {
  if (!extension || extension.apiVersion !== 1 || typeof extension.id !== "string") {
    throw new Error("分页扩展必须声明字符串 id 与 apiVersion: 1")
  }
  return extension
}

const assertInput = (input, extension) => {
  if (!input || typeof input.html !== "string" || typeof input.css !== "string") {
    throw new Error(`扩展 ${extension.id} 返回了无效输入`)
  }
  return { html: input.html, css: input.css }
}

const frozenCopy = (value) => {
  const copy = structuredClone(value)
  const freeze = (item) => {
    if (!item || typeof item !== "object" || Object.isFrozen(item)) return item
    Object.values(item).forEach(freeze)
    return Object.freeze(item)
  }
  return freeze(copy)
}

export const createExtensionHost = (extensions = [], onObserverError = () => undefined) => {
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
