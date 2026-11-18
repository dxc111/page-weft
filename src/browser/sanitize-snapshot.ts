/** Inert markers carry removal diagnostics through preparation and TOC snapshots. */
export const sanitizeEmbeddedMedia = (root: ParentNode) => {
  for (const [index, node] of [...root.querySelectorAll("iframe, object, embed")].entries()) {
    const marker = node.ownerDocument.createElement("template")
    marker.dataset.h2pRemovedMedia = node.tagName.toLowerCase()
    marker.dataset.h2pSourceRef = node.getAttribute("data-h2p-source-ref") || (node.id ? `#${node.id}` : `removed-media-${index + 1}`)
    marker.dataset.h2pMediaUrl = node.getAttribute("src") || node.getAttribute("data") || ""
    node.replaceWith(marker)
  }
}

export const sanitizeMediaHtml = (html: string) => {
  const doc = new DOMParser().parseFromString(html, "text/html")
  sanitizeEmbeddedMedia(doc)
  return `<!doctype html>${doc.documentElement.outerHTML}`
}

export const sanitizeSnapshot = (root: ParentNode) => {
  sanitizeEmbeddedMedia(root)
  root.querySelectorAll("script").forEach((node) => node.remove())
  for (const element of root.querySelectorAll("*")) {
    for (const attribute of [...element.attributes]) {
      if (attribute.name.toLowerCase().startsWith("on")) element.removeAttribute(attribute.name)
    }
    for (const name of ["href", "src", "action", "formaction", "xlink:href"]) {
      const value = element.getAttribute(name)
      if (!value) continue
      try {
        // URL parsing removes embedded ASCII tabs/newlines before reading the scheme.
        if (new URL(value, "https://pageweft.invalid/").protocol === "javascript:") element.removeAttribute(name)
      } catch {
        // Invalid URLs cannot execute; leave resource failure handling to the caller.
      }
    }
  }
}
