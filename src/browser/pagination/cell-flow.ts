import { fragment, textMap } from "./text.js"
import { buildTableGrid, replaceGridRows } from "./table-grid.js"

/** Text offsets include one unit per embedded object or nested table row. */
export const cellFlow = (cell: HTMLTableCellElement) => {
  const source = cell.cloneNode(true) as HTMLTableCellElement
  const objects: Array<(placeholder: HTMLElement) => Element> = []
  for (const node of source.querySelectorAll("table, img, svg, canvas, video, iframe")) {
    if (!source.contains(node)) continue
    const placeholder = document.createElement("span")
    placeholder.dataset.h2pCellObject = String(objects.length)
    const grid = node instanceof HTMLTableElement ? buildTableGrid(node) : undefined
    if (grid?.rows.length) {
      // ponytail: nested rows are atomic units; an over-height inner row uses the configured oversize policy.
      grid.rows.forEach((_, index) => {
        const row = document.createElement("span")
        row.dataset.h2pCellRow = String(index)
        row.textContent = "\uFFFC"
        placeholder.append(row)
      })
      objects.push((piece) => {
        const rows = [...piece.children].map((row) => Number((row as HTMLElement).dataset.h2pCellRow))
        const start = rows[0]!, end = rows.at(-1)! + 1
        const table = node.cloneNode(true) as HTMLTableElement
        table.dataset.h2pTableFragment = start === 0 ? "first" : "continuation"
        if (start > 0) {
          table.removeAttribute("id")
          table.querySelectorAll("[id]").forEach((element) => {
            if (element.closest("thead, colgroup")) element.removeAttribute("id")
          })
          if (table.caption?.style.captionSide !== "bottom") table.caption?.remove()
        }
        if (end < grid.rows.length) {
          table.tFoot?.remove()
          if (table.caption?.style.captionSide === "bottom") table.caption.remove()
        }
        replaceGridRows(table, grid, start, end)
        return table
      })
    } else {
      placeholder.textContent = "\uFFFC"
      objects.push(() => node.cloneNode(true) as Element)
    }
    node.replaceWith(placeholder)
  }
  const map = textMap(source)
  return {
    map,
    slice(start: number, end: number) {
      const piece = fragment(source, map, start, end)
      piece.querySelectorAll<HTMLElement>("[data-h2p-cell-object]").forEach((placeholder) => {
        placeholder.replaceWith(objects[Number(placeholder.dataset.h2pCellObject)]!(placeholder))
      })
      return piece
    }
  }
}
