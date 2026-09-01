const rowGroups = (rows) => {
  const groups = []
  let index = 0
  while (index < rows.length) {
    const group = []
    let finalIndex = index
    do {
      const row = rows[index]
      group.push(row)
      for (const cell of row.cells) {
        finalIndex = Math.max(finalIndex, index + Math.max(1, cell.rowSpan) - 1)
      }
      index += 1
    } while (index <= finalIndex && index < rows.length)
    groups.push(group)
  }
  return groups
}

const inferredColumns = (table) => {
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

const shellFor = (table, first, columns) => {
  const shell = table.cloneNode(false)
  shell.dataset.h2pTableFragment = first ? "first" : "continuation"
  if (!first) shell.removeAttribute("id")

  for (const child of table.children) {
    const tag = child.tagName
    if (tag === "COLGROUP" || (tag === "CAPTION" && first) || tag === "THEAD") {
      shell.append(child.cloneNode(true))
    }
  }
  if (columns) shell.prepend(columns.cloneNode(true))
  return shell
}

const stripRepeatedIds = (node) => {
  node.querySelectorAll("[id]").forEach((element) => element.removeAttribute("id"))
}

const tableGroups = (table) => [...table.tBodies].flatMap((body) =>
  rowGroups([...body.rows]).map((rows) => ({ sourceBody: body, rows }))
)

export const canPaginateTable = (table) => [...table.tBodies].some((body) => body.rows.length > 0)

const appendGroup = (shell, group, bodies) => {
  let body = bodies.get(group.sourceBody)
  if (!body) {
    body = group.sourceBody.cloneNode(false)
    shell.append(body)
    bodies.set(group.sourceBody, body)
  }
  const clones = group.rows.map((row) => row.cloneNode(true))
  clones.forEach((row) => body.append(row))
  return () => {
    clones.forEach((row) => row.remove())
    if (!body.children.length) {
      body.remove()
      bodies.delete(group.sourceBody)
    }
  }
}

export function* tablePaginationSteps(table, writer, path = []) {
  const groups = tableGroups(table)
  if (groups.length === 0) return false

  const columns = inferredColumns(table)
  let groupIndex = 0
  let fragmentIndex = 0

  while (groupIndex < groups.length) {
    const first = fragmentIndex === 0
    const shell = shellFor(table, first, columns)
    const bodies = new Map()
    const trial = writer.startTrial(table, shell, path)
    let accepted = 0

    while (groupIndex < groups.length) {
      const removeGroup = appendGroup(shell, groups[groupIndex], bodies)
      if (trial.fits()) {
        accepted += 1
        groupIndex += 1
      } else {
        removeGroup()
        trial.refresh()
        yield
        break
      }
      yield
    }

    if (accepted === 0 && writer.items > 0) {
      trial.dispose()
      writer.nextPage()
      continue
    }

    if (accepted === 0) {
      trial.dispose()
      appendGroup(shell, groups[groupIndex], bodies)
      groupIndex += 1
      writer.forcePlace(table, shell, path, "table row group")
    } else {
      if (!first) stripRepeatedIds(shell)
      trial.commit()
    }

    fragmentIndex += 1
    if (groupIndex < groups.length) writer.nextPage()
    yield
  }

  const footer = table.tFoot
  if (footer) {
    const lastTable = writer.content.querySelector("table[data-h2p-table-fragment]:last-of-type")
    const footerClone = footer.cloneNode(true)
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
      writer.commitFootnotes(footnoteStage, table)
    }
    yield
  }
  return true
}
