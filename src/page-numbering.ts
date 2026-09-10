import { Schema } from "effect"

const positiveInteger = Schema.Number.pipe(Schema.int(), Schema.between(1, Number.MAX_SAFE_INTEGER))
const templateFields = { header: Schema.optional(Schema.String), footer: Schema.optional(Schema.String) }
export const PageTemplateSchema = Schema.Struct({
  ...templateFields, firstPage: Schema.optional(Schema.Struct(templateFields))
})
export const NumberingSchema = Schema.Union(Schema.Literal(false), Schema.Struct({
  start: Schema.optional(positiveInteger),
  style: Schema.optional(Schema.Literal("decimal", "lower-roman", "upper-roman", "cjk-ideographic")),
  prefix: Schema.optional(Schema.String)
}))
export const PageSectionSchema = Schema.Struct({
  from: Schema.String.pipe(Schema.minLength(1)),
  numbering: Schema.optional(NumberingSchema),
  pageTemplate: Schema.optional(PageTemplateSchema)
})
export type PageNumbering = typeof NumberingSchema.Type
export type PageSection = typeof PageSectionSchema.Type
export const PageLabelSchema = Schema.Struct({
  page: positiveInteger, section: Schema.Number.pipe(Schema.int(), Schema.nonNegative()),
  number: Schema.NullOr(positiveInteger), label: Schema.String,
  sectionPage: positiveInteger, sectionPages: positiveInteger
})
export type PageLabel = typeof PageLabelSchema.Type

/** CSS predefined counter ranges: Roman falls back to decimal, CJK to cjk-decimal. */
export const formatPageNumber = (value: number, style: Exclude<PageNumbering, false>["style"] = "decimal"): string => {
  if (style === "lower-roman" || style === "upper-roman") {
    if (value > 3999) return String(value)
    let roman = ""
    for (const [amount, symbol] of [[1000, "M"], [900, "CM"], [500, "D"], [400, "CD"],
      [100, "C"], [90, "XC"], [50, "L"], [40, "XL"], [10, "X"], [9, "IX"], [5, "V"], [4, "IV"], [1, "I"]] as const) {
      while (value >= amount) { roman += symbol; value -= amount }
    }
    return style === "lower-roman" ? roman.toLowerCase() : roman
  }
  if (style === "cjk-ideographic") {
    const digits = "零一二三四五六七八九"
    if (value > 9999) return String(value).replace(/\d/g, digit => "〇一二三四五六七八九"[Number(digit)]!)
    let text = ""
    let zero = false
    for (let power = 3; power >= 0; power--) {
      const unit = 10 ** power
      const digit = Math.floor(value / unit)
      value %= unit
      if (digit) {
        if (zero) text += digits[0]
        text += `${digits[digit]}${["", "十", "百", "千"][power]}`
        zero = false
      } else if (text && value) zero = true
    }
    return text.replace(/^一十/, "十")
  }
  return String(value)
}
