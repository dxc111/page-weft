import { RenderAbortedError } from "./errors.js"

export const DEFAULT_RENDER_TIMEOUT_MS = 600_000

/** Internal cancellation seam. Late resources still belong to their creator. */
export const abortable = <T>(
  signal: AbortSignal,
  work: () => Promise<T>,
  disposeLate?: (value: T) => void | Promise<unknown>
): Promise<T> => new Promise((resolve, reject) => {
  const abort = () => reject(signal.reason)
  if (signal.aborted) return abort()
  signal.addEventListener("abort", abort, { once: true })
  Promise.resolve().then(() => {
    signal.throwIfAborted()
    return work()
  }).then((value) => {
    if (signal.aborted) {
      void Promise.resolve().then(() => disposeLate?.(value)).catch(() => undefined)
    } else resolve(value)
  }, reject).finally(() => signal.removeEventListener("abort", abort))
})

export class RenderTask {
  readonly #controller = new AbortController()
  readonly #deadline: number
  readonly #timer: ReturnType<typeof setTimeout> | undefined
  readonly #external: AbortSignal | undefined
  readonly #timeoutError: Error
  readonly #abort = () => this.cancel(new RenderAbortedError(this.#external?.reason))

  constructor(timeoutMs: number, timeoutError: Error, signal?: AbortSignal, startedAt = performance.now()) {
    this.#deadline = timeoutMs === 0 ? Infinity : startedAt + timeoutMs
    this.#timeoutError = timeoutError
    this.#external = signal
    if (timeoutMs !== 0) {
      this.#timer = setTimeout(() => this.cancel(timeoutError), Math.max(0, this.#deadline - performance.now()))
    }
    if (signal?.aborted) this.#abort()
    else signal?.addEventListener("abort", this.#abort, { once: true })
  }

  get signal() { return this.#controller.signal }

  get remainingMs() {
    this.check()
    return this.#deadline === Infinity ? 0 : Math.max(1, this.#deadline - performance.now())
  }

  check() {
    if (performance.now() >= this.#deadline) this.cancel(this.#timeoutError)
    this.signal.throwIfAborted()
  }

  wait<T>(work: () => Promise<T>, disposeLate?: (value: T) => void | Promise<unknown>) {
    this.check()
    return abortable(this.signal, work, disposeLate)
  }

  cancel(reason: unknown) { this.#controller.abort(reason) }

  finish() {
    clearTimeout(this.#timer)
    this.#external?.removeEventListener("abort", this.#abort)
  }
}
