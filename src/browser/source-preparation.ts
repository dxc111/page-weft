export type ScriptExecutionOptions = Readonly<{
  enabled?: boolean
  ready?: "load" | "signal"
  timeoutMs?: number
}>

export type PreparationFailure = Readonly<{
  code: "SCRIPT_ERROR" | "SCRIPT_REJECTION" | "SCRIPT_TIMEOUT" | "RESOURCE_ERROR"
  phase: "script" | "resource"
  message: string
  sourceRef?: string
  node?: Readonly<{ tagName: string; html: string }>
}>

export type StableSnapshot = Readonly<{
  html: string
  failures: ReadonlyArray<PreparationFailure>
}>

export class SourcePreparationError extends Error {
  constructor(readonly failures: ReadonlyArray<PreparationFailure>) {
    super(failures.map((failure) => failure.message).join("；") || "输入脚本准备失败")
    this.name = "SourcePreparationError"
  }
}

const bridgeSource = (token: string, ready: "load" | "signal", timeoutMs: number) => `(() => {
  const token = ${JSON.stringify(token)};
  const readyMode = ${JSON.stringify(ready)};
  const timeoutMs = ${JSON.stringify(timeoutMs)};
  const failures = [];
  let loaded = false;
  let signalled = readyMode === "load";
  let finished = false;
  let timer;
  const refOf = element => {
    if (!(element instanceof Element)) return undefined;
    if (!element.dataset.h2pSourceRef) {
      element.dataset.h2pSourceRef = "prepared-" + (document.querySelectorAll("[data-h2p-source-ref]").length + 1);
    }
    return element.dataset.h2pSourceRef;
  };
  addEventListener("error", event => {
    const target = event.target;
    if (target instanceof Element && target !== document.documentElement) {
      failures.push({
        code: "RESOURCE_ERROR", phase: "resource",
        message: "资源加载失败：" + (target.getAttribute("src") || target.getAttribute("href") || target.tagName),
        sourceRef: refOf(target), node: { tagName: target.tagName, html: target.outerHTML }
      });
      return;
    }
    failures.push({ code: "SCRIPT_ERROR", phase: "script", message: event.message || "输入脚本执行失败" });
  }, true);
  addEventListener("unhandledrejection", event => {
    const reason = event.reason;
    failures.push({
      code: "SCRIPT_REJECTION", phase: "script",
      message: reason instanceof Error ? reason.message : String(reason)
    });
  });
  const snapshot = () => {
    if (finished || !loaded || !signalled) return;
    finished = true;
    clearTimeout(timer);
    document.querySelectorAll("*").forEach(refOf);
    const clone = document.cloneNode(true);
    clone.querySelectorAll("script, iframe, object, embed").forEach(node => node.remove());
    clone.querySelectorAll("*").forEach(element => {
      for (const attribute of [...element.attributes]) {
        if (attribute.name.toLowerCase().startsWith("on")) element.removeAttribute(attribute.name);
      }
      for (const name of ["href", "src", "action", "formaction"]) {
        const value = element.getAttribute(name);
        if (value && /^\\s*javascript:/i.test(value)) element.removeAttribute(name);
      }
    });
    const result = {
      token,
      html: "<!doctype html>" + clone.documentElement.outerHTML,
      failures
    };
    globalThis.__H2P_PREPARATION_RESULT__ = result;
    parent.postMessage({ type: "html2pdf:prepared", ...result }, "*");
  };
  addEventListener("html2pdf:ready", () => { signalled = true; snapshot(); }, { once: true });
  addEventListener("load", async () => {
    if (document.fonts) await document.fonts.ready;
    loaded = true;
    snapshot();
  }, { once: true });
  timer = setTimeout(() => {
    if (finished) return;
    failures.push({
      code: "SCRIPT_TIMEOUT", phase: "script",
      message: "脚本准备超过 " + timeoutMs + " ms"
    });
    loaded = true;
    signalled = true;
    snapshot();
  }, timeoutMs);
})()`

export const preparationDocument = (
  html: string,
  token: string,
  options: ScriptExecutionOptions,
  baseUrl?: string
) => {
  const escapedBaseUrl = baseUrl?.replaceAll("&", "&amp;").replaceAll('"', "&quot;")
  const bootstrap = `${escapedBaseUrl ? `<base href="${escapedBaseUrl}">` : ""}<script data-h2p-preparation>${bridgeSource(token, options.ready ?? "load", options.timeoutMs ?? 5_000)}</script>`
  if (/<head(?:\s[^>]*)?>/i.test(html)) return html.replace(/<head(?:\s[^>]*)?>/i, (head) => `${head}${bootstrap}`)
  if (/<html(?:\s[^>]*)?>/i.test(html)) {
    return html.replace(/<html(?:\s[^>]*)?>/i, (root) => `${root}<head>${bootstrap}</head>`)
  }
  return `<!doctype html><html><head>${bootstrap}</head><body>${html}</body></html>`
}

export const prepareSourceHtml = async (
  html: string,
  options: ScriptExecutionOptions | undefined
): Promise<StableSnapshot> => {
  if (!options?.enabled) return { html, failures: [] }
  const token = crypto.randomUUID()
  const frame = document.createElement("iframe")
  frame.hidden = true
  frame.sandbox.add("allow-scripts")
  const timeoutMs = options.timeoutMs ?? 5_000
  let receive: ((event: MessageEvent) => void) | undefined
  const result = new Promise<StableSnapshot>((resolve, reject) => {
    const timeout = window.setTimeout(() => reject(new SourcePreparationError([{
      code: "SCRIPT_TIMEOUT",
      phase: "script",
      message: `脚本准备超过 ${timeoutMs} ms，隔离页面未返回 Stable Snapshot`
    }])), timeoutMs + 1_000)
    receive = (event: MessageEvent) => {
      const value = event.data as { type?: unknown; token?: unknown; html?: unknown; failures?: unknown }
      if (event.source !== frame.contentWindow || value.type !== "html2pdf:prepared" || value.token !== token) return
      window.clearTimeout(timeout)
      window.removeEventListener("message", receive!)
      if (typeof value.html !== "string" || !Array.isArray(value.failures)) {
        reject(new Error("脚本准备返回了无效 Stable Snapshot"))
        return
      }
      resolve({ html: value.html, failures: value.failures as ReadonlyArray<PreparationFailure> })
    }
    window.addEventListener("message", receive)
  })
  frame.srcdoc = preparationDocument(html, token, options)
  document.body.append(frame)
  try {
    return await result
  } finally {
    if (receive) window.removeEventListener("message", receive)
    frame.remove()
  }
}
