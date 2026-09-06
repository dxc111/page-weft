/** Runtime acceptance uses the built bundle; source types keep typecheck independent of dist. */
export const nodeLibrary = () => import(new URL("../../dist/node.js", import.meta.url).href) as Promise<typeof import("../../src/node.js")>
