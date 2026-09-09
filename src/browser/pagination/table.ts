// TypeScript source; bundled for the browser runtime.
import type { PageWriter } from "./page-writer.js"
import { buildTableGrid, replaceGridRows } from "./table-grid.js"
import { splitTableRow } from "./table-cell.js"

const inferredColumns = (table: HTMLTableElement) => {
  if (table.querySelector(":scope > colgroup")) return null
  const row = [...table.rows].find((candidate) => [...candidate.cells].every((cell) => cell.colSpan === 1))
  if (!row) return null
  const tableWidth = table.getBoundingClientRect().width
  if (tableWidth <= 0) return null
  const group = document.createElement("colgroup")
  group.dataset.h2pInferred = ""
  for (const cell of row.cells) {
    const col = document.createElement("col")
    col.style.width = `${(cell.getBoundingClientRect().width / tableWidth) * 100}%`
    group.append(col)
  }
  return group
}

const shellFor = (
  table: HTMLTableElement,
  first: boolean,
  columns: HTMLTableColElement | null
) => {
  const shell = table.cloneNode(false) as HTMLTableElement
  shell.dataset.h2pTableFragment = first ? "first" : "continuation"
  if (!first) shell.removeAttribute("id")

  for (const child of table.children) {
    const tag = child.tagName
    if (tag === "COLGROUP" || (tag === "CAPTION" && first) || tag === "THEAD") {
      const repeated = child.cloneNode(true) as HTMLElement
      if (!first) stripRepeatedIds(repeated)
      shell.append(repeated)
    }
  }
  if (columns) shell.prepend(columns.cloneNode(true))
  return shell
}

const stripRepeatedIds = (node: HTMLElement) => {
  node.removeAttribute("id")
  node.querySelectorAll("[id]").forEach((element) => element.removeAttribute("id"))
}

export const canPaginateTable = (table: HTMLTableElement) =>
  [...table.tBodies].some((body) => body.rows.length > 0)

export function* tablePaginationSteps(
  table: HTMLTableElement,
  writer: PageWriter,
  path: ReadonlyArray<HTMLElement> = []
): Generator<void, boolean, void> {
  const grid = buildTableGrid(table)
  if (grid.rows.length === 0) return false

  const columns = inferredColumns(table)
  let rowIndex = 0
  let fragmentIndex = 0

  while (rowIndex < grid.rows.length) {
    const first = fragmentIndex === 0
    const shell = shellFor(table, first, columns)
    replaceGridRows(shell, grid, rowIndex, rowIndex + 1)
    const trial = writer.startTrial(table, shell, path)
    let acceptedEnd = rowIndex
    let candidateEnd = rowIndex + 1

    while (candidateEnd <= grid.rows.length) {
      replaceGridRows(shell, grid, rowIndex, candidateEnd)
      trial.refresh()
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
      const crossingSpan = grid.cells.some((cell) => cell.rowStart <= rowIndex && cell.rowEnd > rowIndex &&
        (cell.rowStart !== rowIndex || cell.rowEnd !== rowIndex + 1))
      // ponytail: text rows split internally; crossing rowspans and embedded objects use the explicit oversize policy.
      const split = !crossingSpan && (yield* splitTableRow(table, (firstCellPart) => {
        const part = shellFor(table, first && firstCellPart, columns)
        replaceGridRows(part, grid, rowIndex, rowIndex + 1)
        return part
      }, writer, path))
      rowIndex += 1
      if (!split) writer.forcePlace(table, shell, path, "table row group")
    } else {
      replaceGridRows(shell, grid, rowIndex, acceptedEnd)
      trial.refresh()
      trial.commit()
      rowIndex = acceptedEnd
    }

    fragmentIndex += 1
    if (rowIndex < grid.rows.length) writer.nextPage()
    yield
  }

  const footer = table.tFoot
  if (footer) {
    const lastTable = writer.content.querySelector<HTMLTableElement>("table[data-h2p-table-fragment]:last-of-type")
    const footerClone = footer.cloneNode(true) as HTMLTableSectionElement
    lastTable?.append(footerClone)
    const footnoteStage = lastTable ? writer.startFootnoteStage(lastTable) : undefined
    if (!lastTable || !writer.fitsCurrent(table, lastTable)) {
      footnoteStage?.dispose()
      footerClone.remove()
      writer.nextPage()
      const shell = shellFor(table, false, columns)
      shell.append(footer.cloneNode(true))
      if (!writer.tryPlace(table, shell, path)) {
        writer.forcePlace(table, shell, path, "table footer")
      }
    } else {
      if (footnoteStage) writer.commitFootnotes(footnoteStage, table)
    }
    yield
  }
  return true
}
