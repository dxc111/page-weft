import { buildTableGrid, replaceGridRows } from "./table-grid.js"
import { cloneTableFragment } from "./table-fragment.js"
import type { ContentFlow } from "./extensions.js"
import type { LayoutElement } from "./layout-element.js"

/** Row boundaries by default; callers can opt selected rows into cell-content slicing. */
export const createTableContentFlow = (
  table: HTMLTableElement,
  createFlow: (source: LayoutElement) => ContentFlow,
  splitRow: (row: HTMLTableRowElement) => boolean = () => false
): ContentFlow => {
  const grid = buildTableGrid(table)
  const flows = new Map<HTMLTableCellElement, ContentFlow>()
  const starts: number[] = []
  let length = 0
  for (const { source: row } of grid.rows) {
    starts.push(length)
    let size = 1
    if (splitRow(row)) for (const cell of row.cells) {
      const flow = createFlow(cell)
      flows.set(cell, flow)
      size = Math.max(size, flow.length)
    }
    length += size
  }
  starts.push(length)
  return {
    length,
    slice(start, end) {
      if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || start >= end || end > length) {
        throw new RangeError("Table content slice must select a nonempty range within the flow")
      }
      const from = grid.rows.findIndex((_, index) => starts[index + 1]! > start)
      let to = from + 1
      while (to < grid.rows.length && starts[to]! < end) to++
      const shell = cloneTableFragment(table, start === 0, end === length)
      const sources = replaceGridRows(shell, grid, from, to)
      for (const [cell, source] of sources) {
        const flow = flows.get(source)
        if (!flow || cell.hasAttribute("data-h2p-span-continuation")) continue
        const row = grid.cells.find(entry => entry.source === source)!.rowStart
        const left = Math.min(flow.length, Math.max(0, start - starts[row]!))
        const right = Math.min(flow.length, end - starts[row]!)
        const piece = flow.slice(left, right) as HTMLTableCellElement
        if (cell.hasAttribute("rowspan")) piece.setAttribute("rowspan", cell.getAttribute("rowspan")!)
        else piece.removeAttribute("rowspan")
        if (start > starts[row]!) piece.removeAttribute("id")
        cell.replaceWith(piece)
      }
      return shell
    }
  }
}
