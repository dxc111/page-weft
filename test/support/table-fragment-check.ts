import { createTableContentFlow } from "../../src/browser/pagination/table-content.js"

/** Runs in a browser or the host Electron renderer against the real DOM. */
export const checkTableFragments = () => {
  const check = (condition: boolean, message: string) => { if (!condition) throw new Error(message) }
  const root = document.createElement("div")
  root.innerHTML = '<table id="table"><caption style="caption-side:bottom">CAPTION</caption>' +
    '<colgroup id="columns"><col id="column"><col></colgroup><thead id="header"><tr><th id="heading">HEADER</th></tr></thead>' +
    '<tbody id="first"><tr><td id="span" rowspan="0" colspan="2"><b id="content">SPAN</b></td><td>R0</td></tr>' +
    '<tr><td>R1</td></tr><tr><td>R2</td></tr></tbody><tfoot><tr><td>FOOTER</td></tr></tfoot>' +
    '<tbody id="second"><tr><td>R3</td></tr><tr><td>R4</td></tr></tbody></table>'
  const table = root.firstElementChild as HTMLTableElement
  const before = table.outerHTML
  const flow = createTableContentFlow(table, () => { throw new Error("Unexpected cell flow") })
  let slices = 0
  for (let start = 0; start < flow.length; start++) for (let end = start + 1; end <= flow.length; end++) {
    const piece = flow.slice(start, end) as HTMLTableElement
    const rows = [...piece.tBodies].flatMap(body => [...body.rows])
    check(rows.length === end - start, "Wrong row range")
    check(rows.every((row, index) => row.textContent!.includes(`R${start + index}`)), "Row order changed")
    check(!!piece.caption === (end === flow.length), "Bottom caption placement changed")
    check(!!piece.tFoot === (end === flow.length), "Footer placement changed")
    check(!!piece.querySelector("#heading") === (start === 0), "Repeated header IDs")
    if (start > 0 && start < 3) {
      const continuation = rows[0]!.cells[0]!
      check(continuation.textContent === "" && !continuation.id, "Continued span repeats content")
      check(continuation.rowSpan === Math.min(3, end) - start && continuation.colSpan === 2, "Continued span dimensions changed")
      check(continuation.getAttribute("aria-hidden") === "true", "Continued span is not hidden")
    }
    if (start < 3 && end > 3) check(piece.tBodies.length === 2, "Body boundary lost")
    const tags = [...piece.children].map(node => node.tagName)
    const expected = [...(end === flow.length ? ["CAPTION"] : []), "COLGROUP", "THEAD",
      ...(end === flow.length ? ["TFOOT"] : []), ...Array(piece.tBodies.length).fill("TBODY")]
    check(tags.join() === expected.join(), "Fragment shell order changed")
    slices++
  }
  check(table.outerHTML === before, "Slicing mutated the source")

  root.innerHTML = '<table><tbody><tr><td id="a">ABCD</td><td id="b">XY</td></tr>' +
    '<tr><td id="c">EFG</td><td id="d">123</td></tr></tbody></table>'
  const splitFlow = createTableContentFlow(root.firstElementChild as HTMLTableElement, cell => ({
    length: cell.textContent!.length,
    slice(start, end) {
      const piece = cell.cloneNode(false) as HTMLTableCellElement
      piece.textContent = cell.textContent!.slice(start, end)
      return piece
    }
  }), () => true)
  const split = splitFlow.slice(3, 6) as HTMLTableElement
  check([...split.querySelectorAll("td")].map(cell => cell.textContent).join("|") === "D||EF|12", "Cell flow offset changed")
  check(!split.querySelector("#a, #b") && !!split.querySelector("#c, #d"), "Cell continuation IDs changed")

  root.innerHTML = '<table><thead><tr><th>HEADER</th></tr></thead><tbody>' +
    Array.from({ length: 240 }, (_, i) => `<tr><td>ROW${i}</td></tr>`).join("") + '</tbody></table>'
  const frame = document.createElement("iframe")
  document.body.append(frame)
  let copiedRows = 0
  try {
    for (const doc of [document, frame.contentDocument!]) {
      const large = doc.importNode(root.firstElementChild!, true) as HTMLTableElement
      const largeFlow = createTableContentFlow(large, () => { throw new Error("Unexpected cell flow") })
      // Count cross-realm table nodes through their own Node prototype.
      const nodePrototype = Object.getPrototypeOf(Object.getPrototypeOf(doc.createDocumentFragment()))
      const original = nodePrototype.cloneNode
      let count = 0
      nodePrototype.cloneNode = function(this: Node, deep?: boolean) {
        if (this.nodeName === "TR") count++
        else if (deep && this.nodeType === 1) count += (this as Element).querySelectorAll("tr").length
        return original.call(this, deep)
      }
      try {
        const piece = largeFlow.slice(100, 101) as HTMLTableElement
        check(piece.textContent === "HEADERROW100", "Wrong single-row content")
      } finally { nodePrototype.cloneNode = original }
      check(count === 2, `A single-row slice copied ${count} rows`)
      copiedRows = Math.max(copiedRows, count)
    }
  } finally { frame.remove() }
  return { slices, copiedRows }
}
