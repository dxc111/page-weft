export const paperFormats = ["A4", "Letter", "Legal"] as const
export type PaperFormat = typeof paperFormats[number]

export const oversizeModes = ["scale", "overflow"] as const
export type OversizeMode = typeof oversizeModes[number]
