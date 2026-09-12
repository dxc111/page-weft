// TypeScript source; bundled for the browser runtime.
import type { PageWriter } from "./page-writer.js"
import { buildTableGrid, replaceGridRows } from "./table-grid.js"
import { splitTableRow } from "./table-cell.js"
import { createTableShell, setTableEnd } from "./table-fragment.js"

const inferredColumns = (table: HTMLTableElement) => {
  if (table.querySelector(":scope > colgroup")) return null
  const tableWidth = table.getBoundingClientRect().width
  if (tableWidth <= 0) return null
  const row = [...table.rows].find((candidate) => [...candidate.cells].every((cell) => cell.colSpan === 1)
    && Math.abs([...candidate.cells].reduce((width, cell) => width + cell.getBoundingClientRect().width, 0) - tableWidth) <= 2)
  if (!row) return null
  const group = document.createElement("colgroup")
  group.dataset.h2pInferred = ""
  for (const cell of row.cells) {
    const col = document.createElement("col")
    col.style.width = `${(cell.getBoundingClientRect().width / tableWidth) * 100}%`
    group.append(col)
  }
  return group
}

export const canPaginateTable = (table: HTMLTableElement) =>
  [...table.tBodies].some((body) => body.rows.length > 0)

export function* tablePaginationSteps(
  table: HTMLTableElement,
  writer: PageWriter,
  path: ReadonlyArray<HTMLElement> = []
): Generator<void, boolean, void> {
  const header = table.tHead
  if (header && header.getBoundingClientRect().height >= writer.pageContent.clientHeight - 24) {
    // An over-height header must flow once; repeating it leaves no room for data rows.
    const body = document.createElement("tbody")
    for (const attribute of header.attributes) body.setAttribute(attribute.name, attribute.value)
    for (const cell of header.querySelectorAll("th, td")) {
      const style = getComputedStyle(cell)
      const values = ["font", "color", "background-color", "padding", "border-top", "border-right", "border-bottom", "border-left", "text-align"].map(name => [name, style.getPropertyValue(name)] as const)
      for (const [name, value] of values) (cell as HTMLElement).style.setProperty(name, value)
    }
    body.append(...header.rows)
    header.replaceWith(body)
    writer.warnings.push("表头超过单页可用高度，已按正文行分页且不重复表头")
  }
  const grid = buildTableGrid(table)
  if (grid.rows.length === 0) return false

  const columns = inferredColumns(table)
  // Nested row fragments need the same column widths as the complete source table.
  for (const nested of table.querySelectorAll("table")) {
    const group = inferredColumns(nested)
    if (group) nested.prepend(group)
    if (nested.caption) nested.caption.style.captionSide = getComputedStyle(nested.caption).captionSide
  }
  let rowIndex = 0
  let fragmentIndex = 0

  while (rowIndex < grid.rows.length) {
    const first = fragmentIndex === 0
    const shell = createTableShell(table, first, columns)
    replaceGridRows(shell, grid, rowIndex, rowIndex + 1)
    const trial = writer.startTrial(table, shell, path)
    let acceptedEnd = rowIndex
    let candidateEnd = rowIndex + 1

    while (candidateEnd <= grid.rows.length) {
      trial.update(() => {
        replaceGridRows(shell, grid, rowIndex, candidateEnd)
        setTableEnd(shell, table, candidateEnd === grid.rows.length)
      })
      if (trial.fits()) {
        acceptedEnd = candidateEnd
        candidateEnd += 1
      } else break
      yield
    }

    if (acceptedEnd === rowIndex && writer.items > 0) {
      trial.dispose()
      writer.nextPage()
      continue
    }

    if (acceptedEnd === rowIndex) {
      trial.dispose()
      replaceGridRows(shell, grid, rowIndex, rowIndex + 1)
      setTableEnd(shell, table, rowIndex + 1 === grid.rows.length)
      const split = yield* splitTableRow(table, (firstCellPart) => {
        const part = createTableShell(table, first && firstCellPart, columns)
        replaceGridRows(part, grid, rowIndex, rowIndex + 1)
        setTableEnd(part, table, rowIndex + 1 === grid.rows.length)
        return part
      }, writer, path)
      rowIndex += 1
      if (!split) writer.forcePlace(table, shell, path, "table row group")
    } else {
      trial.update(() => {
        replaceGridRows(shell, grid, rowIndex, acceptedEnd)
        setTableEnd(shell, table, acceptedEnd === grid.rows.length)
      })
      trial.commit()
      rowIndex = acceptedEnd
    }

    fragmentIndex += 1
    if (rowIndex < grid.rows.length) writer.nextPage()
    yield
  }

  return true
}
