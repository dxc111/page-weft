// Nested source clones carry the caption side captured while their table was connected.
const isBottomCaption = (caption: HTMLTableCaptionElement) =>
  (caption.isConnected ? getComputedStyle(caption).captionSide : caption.style.captionSide) === "bottom"

const keepsCaption = (caption: HTMLTableCaptionElement, first: boolean, last: boolean) =>
  isBottomCaption(caption) ? last : first

const markFragment = (shell: HTMLTableElement, first: boolean) => {
  shell.dataset.h2pTableFragment = first ? "first" : "continuation"
  if (first) return
  shell.removeAttribute("id")
  shell.querySelectorAll("[id]").forEach(element => {
    if (element.closest("thead, colgroup")) element.removeAttribute("id")
  })
}

/** Nested rows retain source child order: author sibling selectors can depend on it. */
export const cloneTableFragment = (table: HTMLTableElement, first: boolean, last: boolean) => {
  const shell = table.cloneNode(false) as HTMLTableElement
  // Body rows are materialized from the grid; copying them here only to discard
  // them makes every small slice allocate the entire source table.
  for (const child of table.childNodes) {
    if (child.nodeName === "TBODY") continue
    if (child === table.caption && !keepsCaption(table.caption!, first, last)) continue
    if (child === table.tFoot && !last) continue
    shell.append(child.cloneNode(true))
  }
  markFragment(shell, first)
  return shell
}

export const createTableShell = (
  table: HTMLTableElement,
  first: boolean,
  columns: HTMLTableColElement | null = null
) => {
  const shell = table.cloneNode(false) as HTMLTableElement
  for (const child of table.children) {
    const tag = child.tagName
    if (tag === "COLGROUP" || (tag === "CAPTION" && keepsCaption(child as HTMLTableCaptionElement, first, false)) || tag === "THEAD") {
      shell.append(child.cloneNode(true))
    }
  }
  markFragment(shell, first)
  if (columns) shell.prepend(columns.cloneNode(true))
  return shell
}

export const setTableEnd = (shell: HTMLTableElement, table: HTMLTableElement, last: boolean) => {
  shell.querySelectorAll(":scope > [data-h2p-table-end]").forEach((node) => node.remove())
  if (!last) return
  for (const node of [table.tFoot, table.caption]) {
    if (!node || (node.tagName === "CAPTION" && !keepsCaption(node as HTMLTableCaptionElement, false, last))) continue
    const clone = node.cloneNode(true) as HTMLElement
    clone.dataset.h2pTableEnd = ""
    shell.append(clone)
  }
}
