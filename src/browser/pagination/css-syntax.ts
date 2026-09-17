export const syntaxMask = (css: string) => {
  const masked = css.split("")
  let quote: string | undefined
  let comment = false
  for (let index = 0; index < css.length; index += 1) {
    const character = css[index]
    const next = css[index + 1]
    if (comment) {
      masked[index] = " "
      if (character === "*" && next === "/") {
        masked[index + 1] = " "
        comment = false
        index += 1
      }
    } else if (quote) {
      masked[index] = " "
      if (character === "\\") {
        if (index + 1 < css.length) masked[++index] = " "
      } else if (character === quote) quote = undefined
    } else if (character === "/" && next === "*") {
      masked[index] = masked[index + 1] = " "
      comment = true
      index += 1
    } else if (character === '"' || character === "'") {
      masked[index] = " "
      quote = character
    } else if (character === "\\") {
      // An escaped quote or brace in an identifier is not CSS syntax.
      if (index + 1 < css.length) index += 1
    }
  }
  return masked.join("")
}

export const matchingBrace = (masked: string, opening: number) => {
  let depth = 1
  for (let index = opening + 1; index < masked.length; index += 1) {
    if (masked[index] === "\\") { index += 1; continue }
    if (masked[index] === "{") depth += 1
    if (masked[index] === "}") depth -= 1
    if (depth === 0) return index
  }
  return -1
}
