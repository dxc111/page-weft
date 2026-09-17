import { contentFlow } from "./cell-flow.js"
import type { PageWriter } from "./page-writer.js"

/** Split cell contents independently while preserving the row's columns. */
export function* splitTableRow(
  table: HTMLTableElement, makeShell: (first: boolean) => {
    table: HTMLTableElement; sources: Map<HTMLTableCellElement, HTMLTableCellElement>
  },
  writer: PageWriter, path: ReadonlyArray<HTMLElement>
): Generator<void, boolean, void> {
  const { table: initial, sources } = makeShell(true)
  const row = initial.tBodies[0]?.rows[0]
  if (!row) return false
  const cells = [...row.cells]
  const flows = cells.map(cell => contentFlow(cell.hasAttribute("data-h2p-span-continuation") ? cell : sources.get(cell)!, writer))
  const maps = flows.map((flow) => flow.map)
  const offsets = cells.map(() => 0)
  let first = true
  while (maps.some((map, index) => offsets[index]! < map.boundaries.length - 1)) {
    const shell = first ? initial : makeShell(false).table
    const rowClone = shell.tBodies[0]!.rows[0]!
    if (!first) {
      rowClone.removeAttribute("id")
      shell.tBodies[0]!.removeAttribute("id")
    }
    const ends = [...offsets]
    const trial = writer.startTrial(table, shell, path)
    const replace = (index: number, end: number) => {
      const map = maps[index]!
      const piece = flows[index]!.slice(map.boundaries[offsets[index]!]!, map.boundaries[end]!)
      // Output row spans can be shorter than the connected source used for line measurement.
      if (cells[index]!.hasAttribute("rowspan")) piece.setAttribute("rowspan", cells[index]!.getAttribute("rowspan")!)
      else piece.removeAttribute("rowspan")
      if (!first && map.total === 0) piece.removeAttribute("id")
      trial.update(() => rowClone.cells[index]!.replaceWith(piece))
    }
    offsets.forEach((offset, index) => replace(index, offset))
    for (let index = 0; index < cells.length; index++) {
      let low = offsets[index]! + 1
      let high = maps[index]!.boundaries.length - 1
      while (low <= high) {
        const middle = Math.floor((low + high) / 2)
        replace(index, middle)
        if (trial.fits()) { ends[index] = middle; low = middle + 1 }
        else high = middle - 1
        yield
      }
      ends[index] = yield* flows[index]!.breakAt(offsets[index]!, ends[index]!)
      replace(index, ends[index]!)
    }
    if (ends.every((end, index) => end === offsets[index]) || !trial.fits()) {
      if (!first) maps.forEach((map, index) => replace(index, map.boundaries.length - 1))
      trial.dispose()
      if (first) return false
      writer.forcePlace(table, shell, path, "table cell remainder")
      return true
    }
    // Reserve the final caption/footer while splitting the last row, but emit it only once.
    if (maps.some((map, index) => ends[index]! < map.boundaries.length - 1)) {
      trial.update(() => shell.querySelectorAll(":scope > [data-h2p-table-end]").forEach((node) => node.remove()))
    }
    trial.commit()
    writer.recordDecision({ code: "TABLE_CELL_SPLIT", sourceRef: writer.refOf(table),
      page: Number(writer.page.dataset.pageNumber), decision: "continue-text-cells" })
    ends.forEach((end, index) => { offsets[index] = end })
    first = false
    if (maps.some((map, index) => offsets[index]! < map.boundaries.length - 1)) writer.nextPage()
    yield
  }
  return !first
}
