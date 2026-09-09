/** Self-contained: also serialized into the isolated script preparation document. */
export const cloneRenderedTree = <T extends Node>(source: T): T => {
  const clone = source.cloneNode(true) as T
  const elements = (node: Node): Element[] => [
    ...(node.nodeType === 1 ? [node as Element] : []),
    ...("querySelectorAll" in node ? (node as ParentNode).querySelectorAll("*") : [])
  ]
  const originals = elements(source)
  const copies = elements(clone)
  let result: Node = clone
  originals.forEach((element, index) => {
    const copy = copies[index]!
    if (element.tagName === "CANVAS") {
      const canvas = element as HTMLCanvasElement
      const image = element.ownerDocument.createElement("img")
      for (const attribute of copy.attributes) image.setAttribute(attribute.name, attribute.value)
      // Reading a tainted canvas must fail explicitly rather than produce a blank export.
      image.src = canvas.toDataURL("image/png")
      image.dataset.pageweftCanvas = ""
      const style = element.ownerDocument.defaultView?.getComputedStyle(element)
      image.style.width = style?.width && style.width !== "auto" ? style.width : `${canvas.width}px`
      image.style.height = style?.height && style.height !== "auto" ? style.height : `${canvas.height}px`
      image.alt = element.getAttribute("aria-label") ?? element.textContent ?? ""
      if (copy.isSameNode(clone)) result = image
      else copy.replaceWith(image)
    } else if (element.tagName === "INPUT") {
      const input = element as HTMLInputElement
      if (input.type !== "file" && input.type !== "password") copy.setAttribute("value", input.value)
      if (input.checked) copy.setAttribute("checked", "")
      else copy.removeAttribute("checked")
    } else if (element.tagName === "TEXTAREA") {
      copy.textContent = (element as HTMLTextAreaElement).value
    } else if (element.tagName === "OPTION") {
      if ((element as HTMLOptionElement).selected) copy.setAttribute("selected", "")
      else copy.removeAttribute("selected")
    }
  })
  return result as T
}
