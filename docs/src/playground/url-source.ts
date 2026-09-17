type FetchedSource = { html: string; url: string }

const load = async (url: string, signal: AbortSignal, kind = "html"): Promise<FetchedSource> => {
  const endpoint = new URL("./api/source", location.href)
  endpoint.searchParams.set("url", url)
  if (kind === "css") endpoint.searchParams.set("kind", kind)
  const response = await fetch(endpoint, { signal, credentials: "omit" })
  if (!response.headers.get("content-type")?.includes("application/json")) {
    throw new Error("此部署未启用网址加载服务。请启动完整文档服务，或切换到 HTML 输入。")
  }
  const result = await response.json() as FetchedSource & { error?: string }
  if (!response.ok) throw new Error(result.error ?? "网页加载失败。")
  return result
}

const absolute = (value: string, base: string) => {
  try {
    const url = new URL(value, base)
    return ["https:", "http:"].includes(url.protocol) ? url.href : ""
  } catch { return "" }
}

const resourceCss = (css: string, base: string) => css
  .replace(/@import\s+(?:url\([^)]*\)|["'][^"']*["'])[^;]*;/gi, "")
  .replace(/url\(\s*(["']?)(.*?)\1\s*\)/gi, (_match, _quote, value: string) => {
    if (value.startsWith("data:") || value.startsWith("#")) return `url(${JSON.stringify(value)})`
    return `url(${JSON.stringify(absolute(value, base))})`
  })

export const importWebpage = async (url: string, signal: AbortSignal) => {
  const source = await load(url, signal)
  const parsed = new DOMParser().parseFromString(source.html, "text/html")
  const base = absolute(parsed.querySelector("base[href]")?.getAttribute("href") ?? source.url, source.url) || source.url
  const styles: string[] = []
  const warnings: string[] = []
  for (const node of parsed.querySelectorAll<HTMLStyleElement | HTMLLinkElement>('style, link[rel~="stylesheet"][href]')) {
    try {
      const sheet = node.tagName === "STYLE" ? { html: node.textContent ?? "", url: base }
        : await load(absolute(node.getAttribute("href")!, base), signal, "css")
      const css = resourceCss(sheet.html, sheet.url)
      styles.push(node.media ? `@media ${node.media} { ${css} }` : css)
    } catch (error) {
      signal.throwIfAborted()
      warnings.push(`样式表未加载：${error instanceof Error ? error.message : "请求失败"}`)
    }
  }
  parsed.querySelectorAll("script, iframe, object, embed, base, meta, link, style, form, input, button, textarea, select").forEach((node) => node.remove())
  for (const node of parsed.querySelectorAll("*")) {
    for (const attribute of [...node.attributes]) {
      if (/^on/i.test(attribute.name) || ["srcdoc", "srcset", "autofocus", "formaction"].includes(attribute.name)) node.removeAttribute(attribute.name)
    }
    for (const name of ["src", "href", "poster", "xlink:href"]) {
      const value = node.getAttribute(name)
      if (!value || value.startsWith("#") || (name === "src" && value.startsWith("data:image/"))) continue
      const resolved = absolute(value, base)
      if (resolved) node.setAttribute(name, resolved)
      else node.removeAttribute(name)
    }
    if (node.hasAttribute("style")) node.setAttribute("style", resourceCss(node.getAttribute("style")!, base))
    if (node.tagName === "A") { node.setAttribute("target", "_blank"); node.setAttribute("rel", "noopener noreferrer") }
  }
  if (!parsed.body.textContent?.trim() && !parsed.querySelector("img")) throw new Error("网页没有静态正文；动态页面可复制渲染后的 HTML 再体验。")
  return { html: `<!doctype html>${parsed.documentElement.outerHTML}`, css: styles.join("\n"), url: source.url, warnings }
}
