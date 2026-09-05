/** Self-contained so the same sanitizer can run inside the preparation iframe. */
export const sanitizeSnapshot = (root: ParentNode) => {
  root.querySelectorAll("script, iframe, object, embed").forEach((node) => node.remove())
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
