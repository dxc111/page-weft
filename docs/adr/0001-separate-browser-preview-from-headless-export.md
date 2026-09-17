---
status: accepted
---

# 浏览器预览与 headless 导出使用独立 adapter

Host Browser Preview 必须在调用方浏览器内独立运行，不调用 CLI、Node 或本地 HTTP 服务；CLI 和 Node 通过 Puppeteer Core 类 headless adapter 生成 PDF。两种 adapter 只共享 deep Pagination module 和 Stable Snapshot 语义，因为预览需要宿主交互与 DOM 页面，而导出需要受控 Chromium 和 PDF 数据，把 HTTP 作为共同 seam 会错误耦合两种交付方式。

输入脚本只在一次性隔离 realm 中显式执行，ready 后生成惰性 Stable Snapshot 再分页。ready 仅表示准备完成，不代表成功，也不会自动忽略失败。Failure Policy 由宿主代码拥有，只能返回有限、可验证的处理决定；它不向调用方暴露分页中的 live DOM。宿主校验准备结果，并处理传递到宿主的结构化失败。输入遵循本地可信内容约束，不承诺抵御同 realm 主动篡改 runtime 或准备结果的脚本。
