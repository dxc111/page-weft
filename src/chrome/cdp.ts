export class CdpProtocolError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "CdpProtocolError"
  }
}

type Pending = {
  readonly resolve: (value: unknown) => void
  readonly reject: (error: Error) => void
}

type CdpResponse = {
  readonly id?: number
  readonly result?: unknown
  readonly error?: { readonly code: number; readonly message: string }
}

export class CdpConnection {
  readonly #socket: WebSocket
  readonly #pending = new Map<number, Pending>()
  #nextId = 1

  private constructor(socket: WebSocket) {
    this.#socket = socket
    socket.addEventListener("message", (event) => this.#onMessage(event))
    socket.addEventListener("close", () => this.#rejectAll(new CdpProtocolError("Chrome 连接已关闭")))
    socket.addEventListener("error", () => this.#rejectAll(new CdpProtocolError("Chrome 连接失败")))
  }

  static connect(url: string): Promise<CdpConnection> {
    return new Promise((resolve, reject) => {
      const socket = new WebSocket(url)
      socket.addEventListener("open", () => resolve(new CdpConnection(socket)), { once: true })
      socket.addEventListener("error", () => reject(new CdpProtocolError("无法连接 Chrome DevTools")), {
        once: true
      })
    })
  }

  send<A>(method: string, params: object = {}, sessionId?: string): Promise<A> {
    const id = this.#nextId++
    return new Promise<A>((resolve, reject) => {
      this.#pending.set(id, { resolve: (value) => resolve(value as A), reject })
      this.#socket.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }))
    })
  }

  close() {
    this.#socket.close()
  }

  #onMessage(event: MessageEvent) {
    const message = JSON.parse(String(event.data)) as CdpResponse
    if (!message.id) return
    const pending = this.#pending.get(message.id)
    if (!pending) return
    this.#pending.delete(message.id)
    if (message.error) {
      pending.reject(new CdpProtocolError(`${message.error.message} (${message.error.code})`))
    } else {
      pending.resolve(message.result)
    }
  }

  #rejectAll(error: Error) {
    for (const pending of this.#pending.values()) pending.reject(error)
    this.#pending.clear()
  }
}
