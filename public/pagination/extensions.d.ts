export type ExtensionInput = Readonly<{ html: string; css: string }>
export type ExtensionEvent = Readonly<Record<string, unknown> & { type: string }>

export type PaginationExtension = Readonly<{
  id: string
  apiVersion: 1
  transformInput?: (input: ExtensionInput) => ExtensionInput | Promise<ExtensionInput>
  observe?: (event: ExtensionEvent) => void | Promise<void>
}>

export type ExtensionHost = Readonly<{
  transformInput: (input: ExtensionInput) => Promise<ExtensionInput>
  observe: (event: ExtensionEvent) => Promise<void>
}>

export declare const createExtensionHost: (
  extensions?: ReadonlyArray<PaginationExtension>,
  onObserverError?: (extension: PaginationExtension, error: unknown) => void
) => ExtensionHost
