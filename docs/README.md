# Pageweft Docs

独立开发者文档与在线体验站，使用已确定的深色与青绿配色。所有站点代码均位于此目录；现有架构和研究 Markdown 保持原位。

```bash
# 仓库根目录
pnpm install
pnpm --dir docs dev
pnpm --dir docs build
pnpm --dir docs start
```

开发地址：`http://127.0.0.1:6006/`。默认展示在线体验；开发者文档入口暂时隐藏，原文档路由保留。在线体验为 `/#/playground`。

发布时只需复制 `docs/dist/`，用 Node.js 20.19+ 执行 `HOST=0.0.0.0 PORT=8080 node server.mjs`。产物不依赖仓库或 node_modules；支持 HTTPS 反向代理与 `BASE_PATH=/pageweft/` 子路径。

`public/` 可以单独静态托管；网址导入需要同目录的 Node 服务。网址模式读取公开静态 HTML 与页面链接的全部样式表，不执行远程 JavaScript、登录或突破反爬；页面资源和嵌套 CSS 导入可能导致与原网页不同。HTML 输入在浏览器中排版与预览，Node PDF 示例在开发者自己的环境执行。

代理网络若返回保留的 Fake-IP，可用 `PAGEWEFT_DOCS_DNS=cloudflare pnpm dev` 显式启用公网 DNS 查询；默认仍使用系统 DNS。

维护与部署说明见 [content/deployment.md](content/deployment.md)，设计依据见 [playground-design.md](playground-design.md)，内置文档的原作、数据与参考站见 [example-sources.md](example-sources.md)。
