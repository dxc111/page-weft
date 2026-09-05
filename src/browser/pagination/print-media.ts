const printQuery = (query: string): string => {
  // CSSOM supplies a parsed query. Only substitute its leading media type;
  // feature conditions and strings remain browser-owned.
  const match = /^(?:(not|only)\s+)?([a-z][a-z0-9-]*)(?=\s|$)/i.exec(query)
  if (!match) return query
  const modifier = match[1]?.toLowerCase()
  const type = match[2]!.toLowerCase()
  if (type === "not" || type === "only") return query
  if (type === "print" || type === "all") {
    return `${modifier === "not" ? "not " : ""}all${query.slice(match[0].length)}`
  }
  // `not screen and (...)` negates the entire query, so it is always true in print.
  return modifier === "not" ? "all" : "not all"
}

/** Apply print media types without changing the host browser's media environment. */
export const usePrintMedia = (sheet: CSSStyleSheet | null) => {
  const visit = (rules: CSSRuleList) => {
    for (const rule of rules) {
      if (rule instanceof CSSMediaRule) {
        rule.media.mediaText = [...rule.media].map(printQuery).join(", ")
      }
      if ("cssRules" in rule) visit((rule as CSSGroupingRule).cssRules)
    }
  }
  if (sheet) visit(sheet.cssRules)
}
