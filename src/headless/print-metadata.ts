import type { Page } from "puppeteer-core"
import type { PrintMetadataInput } from "../browser/print-metadata.js"
import type { PrintDocument } from "../print-document.js"
import { completePdf } from "./complete-pdf.js"

export const addPdfMetadata = async (bytes: Uint8Array, browserPage: Page, input: PrintMetadataInput): Promise<Uint8Array> => {
  const metadata = await browserPage.evaluate(input =>
    (globalThis as typeof globalThis & {
      collectPrintMetadata: (input: PrintMetadataInput) => Omit<PrintDocument, "html">
    }).collectPrintMetadata(input), input)
  return completePdf(bytes, metadata)
}
