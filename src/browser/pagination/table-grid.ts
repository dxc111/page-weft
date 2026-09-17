export type GridRow = Readonly<{
  source: HTMLTableRowElement
  body: HTMLTableSectionElement
}>

type GridCell = Readonly<{
  source: HTMLTableCellElement
  rowStart: number
  rowEnd: number
  column: number
}>

export type TableGrid = Readonly<{
  rows: ReadonlyArray<GridRow>
  cells: ReadonlyArray<GridCell>
}>

export const buildTableGrid = (table: HTMLTableElement): TableGrid => {
  const rows: GridRow[] = []
  const cells: GridCell[] = []

  for (const body of table.tBodies) {
    const bodyRows = [...body.rows]
    const rowOffset = rows.length
    const occupiedUntil: number[] = []
    bodyRows.forEach((row, localRow) => {
      rows.push({ source: row, body })
      let column = 0
      for (const cell of row.cells) {
        while ((occupiedUntil[column] ?? 0) > localRow) column += 1
        const rowSpan = cell.rowSpan === 0
          ? bodyRows.length - localRow
          : Math.max(1, cell.rowSpan)
        const colSpan = Math.max(1, cell.colSpan)
        const rowEnd = Math.min(bodyRows.length, localRow + rowSpan)
        cells.push({
          source: cell,
          rowStart: rowOffset + localRow,
          rowEnd: rowOffset + rowEnd,
          column
        })
        for (let offset = 0; offset < colSpan; offset += 1) {
          occupiedUntil[column + offset] = rowEnd
        }
        column += colSpan
      }
    })
  }
  return { rows, cells }
}

const stripIds = (root: HTMLElement) => {
  root.removeAttribute("id")
  root.querySelectorAll("[id]").forEach((node) => node.removeAttribute("id"))
}

export const replaceGridRows = (
  table: HTMLTableElement,
  grid: TableGrid,
  start: number,
  end: number
) => {
  const sources = new Map<HTMLTableCellElement, HTMLTableCellElement>()
  table.querySelectorAll(":scope > tbody").forEach((body) => body.remove())
  const bodies = new Map<HTMLTableSectionElement, HTMLTableSectionElement>()

  for (let rowIndex = start; rowIndex < end; rowIndex += 1) {
    const row = grid.rows[rowIndex]!
    let body = bodies.get(row.body)
    if (!body) {
      body = row.body.cloneNode(false) as HTMLTableSectionElement
      const bodyStart = grid.rows.findIndex((candidate) => candidate.body === row.body)
      if (start > bodyStart) body.removeAttribute("id")
      table.append(body)
      bodies.set(row.body, body)
    }

    const rowClone = row.source.cloneNode(false) as HTMLTableRowElement
    const cells = grid.cells
      .filter((cell) => cell.rowStart === rowIndex
        || (rowIndex === start && cell.rowStart < start && cell.rowEnd > start))
      .sort((left, right) => left.column - right.column)
    for (const cell of cells) {
      const clone = cell.source.cloneNode(true) as HTMLTableCellElement
      const continued = cell.rowStart < start
      const span = Math.min(cell.rowEnd, end) - Math.max(cell.rowStart, start)
      if (span > 1) clone.rowSpan = span
      else clone.removeAttribute("rowspan")
      if (continued) {
        stripIds(clone)
        clone.replaceChildren()
        clone.dataset.h2pSpanContinuation = ""
        clone.setAttribute("aria-hidden", "true")
      }
      rowClone.append(clone)
      sources.set(clone, cell.source)
    }
    body.append(rowClone)
  }
  return sources
}

export const inferredColumns = (table: HTMLTableElement) => {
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
