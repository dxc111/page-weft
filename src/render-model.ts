export const paperFormats = ["A4", "A5", "Letter", "Legal"] as const
export type PaperFormat = typeof paperFormats[number]

export const oversizeModes = ["scale", "overflow", "error"] as const
export type OversizeMode = typeof oversizeModes[number]
