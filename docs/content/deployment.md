# 开发与独立部署

文档站位于根目录 `docs/`，是独立的 pnpm 工作区包。界面、开发者说明和网址加载服务都属于这个包；分页内核来自根包 Pageweft。

## 本地开发

在仓库根目录安装依赖，然后启动文档包：

```bash
pnpm install
pnpm --dir docs dev
```

默认地址为 `http://127.0.0.1:6006/`。根目录的 `pnpm dev` 是同一入口。修改分页内核会重载在线体验；不需要先生成 SDK 的 `dist/`。

| 位置 | 内容 |
| --- | --- |
| `docs/content/*.md` | 开发者文档 |
| `docs/src/doc-view.ts` | 文档导航、搜索、页内目录与复制 |
| `docs/src/playground/` | HTML / 网址输入、预览、报告与接入代码 |
| `docs/server/` | 公开网址加载与生产静态服务 |
| `docs/build.ts` | 独立站点、服务端和匹配 SDK 的构建 |
| `src/browser/pagination/` | 根包的分页内核 |

## 构建发布产物

```bash
pnpm --dir docs build
```

构建结果在 `docs/dist/`：

```text
dist/
  server.mjs                 # 无第三方运行时依赖的 Node 服务
  public/
    index.html               # 文档与在线体验
    assets/                  # 浏览器代码与样式
    downloads/pageweft.tgz    # 与本次构建匹配的 SDK 安装包
```

将整个 `docs/dist/` 复制到服务器，不需要复制仓库或安装 node_modules。运行环境为 Node.js 20.19+。

## 启动独立服务

在发布目录执行：

```bash
HOST=0.0.0.0 PORT=8080 node server.mjs
```

使用托管平台或反向代理为该端口配置 HTTPS。公开站点不需要 API 密钥或数据库。根目录中也可执行 `pnpm run start:docs`，默认仅监听 `127.0.0.1:4173`。

如需挂载到子路径：

```bash
HOST=0.0.0.0 PORT=8080 BASE_PATH=/pageweft/ node server.mjs
```

访问 `/pageweft/`，API 与下载路径会跟随站点前缀。文档使用 hash 路由，刷新和分享具体章节不需要服务端额外配置路由。

## 静态托管的能力

只发布 `public/` 时，开发者文档、HTML 在线排版、报告和代码下载可用。**网址模式需要同时部署 Node 服务或下述 Vercel Function**；纯静态托管没有网址加载 API，会给出明确提示。

服务器只加载公开 HTTP / HTTPS 网页及样式表，不运行远程脚本，不传递登录 Cookie。限制包括标准端口、公网 DNS 地址、每次重定向重新检查、连接地址固定、15 秒单次请求及最多 4 个并发请求。

HTML / CSS 不设内容大小上限，外部样式表按文档顺序全部导入；在线体验不设导入或分页任务的总时限，可随时手动取消。单次网络请求仍有超时保护。

## Vercel 部署

在 Vercel 中导入私有仓库 `dxc111/page-weft`，项目名使用 `page-weft`，Root Directory 保持仓库根目录，Node.js 选择 24.x。

根目录 `vercel.json` 已设置 `pnpm run build:docs` 和输出目录 `docs/dist/public`。`api/source.ts` 复用文档站的网址读取接口，由 Vercel Node Function 提供 `/api/source`；不需要运行常驻 `server.mjs`，也不需要 API 密钥。生产分支为 `main`，连接 Git 集成后可在推送时自动构建。

已登录 Vercel CLI 时，也可从仓库根目录发布已提交的版本：

```bash
pnpm dlx vercel link --project page-weft
pnpm dlx vercel deploy --prod
```

本站不在 Vercel 内启动 Chromium；排版预览在访问者浏览器中完成，Node / CLI PDF 导出仍在开发者自己的环境执行。网址导入受 Vercel 平台的函数时长与响应大小约束，超大网页可改为粘贴 HTML，或部署独立 Node 服务。

首页和 `/index.html` 经 `api/index.ts` 返回，每次响应生成与 HTML 一致的 CSP nonce，并禁止共享缓存；静态资源与安装包继续由 CDN 提供。输入脚本仍在隔离 iframe 中执行，不需要放开主页面的 `unsafe-inline`。

首页必须使用 `routes` 在静态文件匹配前转入函数；高层 `rewrites` 会让现有 `index.html` 优先返回，绕过 nonce 和 CSP。发布验收应检查 `/` 与 `/index.html` 的实际响应头和 HTML，不能仅凭动态示例可运行判断安全配置已经生效。

发布后匿名检查首页、全部示例（包括动态周报和缺图处理）、`/api/source?url=https%3A%2F%2Fexample.com` 和 `/downloads/pageweft.tgz`。GitHub 仓库保持私有，生产站点提供公开访问。

## 代理网络中的域名解析

默认使用系统 DNS。如果开发网络把公网域名解析为 `198.18.*` 等保留地址，私网保护会拒绝请求。可显式使用 Cloudflare 的 DNS over HTTPS：

```bash
PAGEWEFT_DOCS_DNS=cloudflare pnpm dev
# 独立产物：PAGEWEFT_DOCS_DNS=cloudflare node server.mjs
```

此配置只将目标域名交给 Cloudflare 查询 IPv4 地址；网页仍由本站服务加载，返回地址与每次重定向仍经过公网检查，连接仍固定到检查后的地址。不要通过放行保留地址解决 Fake-IP 问题。

## 验收

```bash
pnpm run typecheck
pnpm run build:docs
pnpm run test:docs
```

文档验收从实际产物执行 HTML 编辑、网址导入、示例、文档导航、窄屏和代码复制；下载的安装包在独立消费者中运行浏览器预览和 Node PDF 导出。修改内核后运行根目录 `pnpm check`。

部署产物可以公开，源码仓库的访问权限独立管理。发布包会包含浏览器实现和 SDK；不要把私人输入、密钥或本机日志加入发布目录。
