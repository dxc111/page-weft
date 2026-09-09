import gettingStarted from "../content/getting-started.md?raw"
import browser from "../content/browser.md?raw"
import node from "../content/node.md?raw"
import diagnostics from "../content/diagnostics.md?raw"
import recipes from "../content/recipes.md?raw"
import deployment from "../content/deployment.md?raw"
import desktop from "../desktop-integration.md?raw"

export const guides = [
  { id: "getting-started", title: "快速开始", group: "开始使用", body: gettingStarted },
  { id: "browser", title: "浏览器 API", group: "开发者接口", body: browser },
  { id: "node", title: "Node.js 与 CLI", group: "开发者接口", body: node },
  { id: "desktop", title: "Desktop 接入", group: "开发者接口", body: desktop },
  { id: "diagnostics", title: "错误与诊断", group: "开发者接口", body: diagnostics },
  { id: "recipes", title: "目录、脚注与脚本", group: "进阶使用", body: recipes },
  { id: "deployment", title: "开发与独立部署", group: "进阶使用", body: deployment }
] as const
