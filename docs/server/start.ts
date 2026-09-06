import { fileURLToPath } from "node:url"
import { createDocsServer } from "./http-server.js"

const root = fileURLToPath(new URL("./public/", import.meta.url))
const port = Number(process.env.PORT ?? 4173)
const host = process.env.HOST ?? "127.0.0.1"
const base = process.env.BASE_PATH ?? "/"
createDocsServer(root, base).listen(port, host, () => console.log(`Pageweft Docs: http://${host}:${port}${base}`))
