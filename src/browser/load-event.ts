export const waitForLoad = (target: EventTarget, signal: AbortSignal, message: string) =>
  new Promise<void>((resolve, reject) => {
    const cleanup = () => {
      target.removeEventListener("load", loaded)
      target.removeEventListener("error", failed)
      signal.removeEventListener("abort", aborted)
    }
    const loaded = () => { cleanup(); resolve() }
    const failed = () => { cleanup(); reject(new Error(message)) }
    const aborted = () => { cleanup(); reject(signal.reason) }
    if (signal.aborted) return aborted()
    target.addEventListener("load", loaded, { once: true })
    target.addEventListener("error", failed, { once: true })
    signal.addEventListener("abort", aborted, { once: true })
  })
