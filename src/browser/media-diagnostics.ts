import type { RenderRequest } from "../contract.js"
import { PageweftError } from "../errors.js"
import type { PaginationDecision } from "../pagination-report.js"
import { warn, type RenderUpdates } from "./render-updates.js"

export const collectRemovedMedia = (root: ParentNode, request: RenderRequest, warnings: string[],
  decisions: PaginationDecision[], events?: RenderUpdates, page: number | null = null) => {
  for (const marker of root.querySelectorAll<HTMLElement>("template[data-h2p-removed-media]")) {
    const { h2pRemovedMedia: tagName, h2pSourceRef: sourceRef = "removed-media", h2pMediaUrl: url = "" } = marker.dataset
    const message = `已安全移除媒体 ${tagName} (${sourceRef})${url ? `：${url}` : ""}；请预先提供静态封面、文字和链接`
    marker.remove()
    if (request.resourceMode === "error") throw new PageweftError("RESOURCE_FAILED", "layout", message)
    warn(warnings, events, "CONTENT_MEDIA_REMOVED", message, { sourceRef, ...(page ? { page } : {}) })
    decisions.push(Object.freeze({ code: "CONTENT_MEDIA_REMOVED", sourceRef, page,
      decision: "remove-unsafe-media", tagName, url }))
  }
}
