# 文档站设计依据

参考用户指定的 [Touch2Tech Playground / Kusal C.](https://dribbble.com/shots/26363150-Touch2Tech-Playground) 和作者的 [可交互作品](https://t2t.framer.website/clickzone)。已实际查看页面中的按键、轨道、面板边缘和按压效果；借鉴实体控件的层次，使用确认的深色与青绿配色，未复用参考素材。

- 工作区信息组织参考 [TypeScript Playground](https://www.typescriptlang.org/play/)：在线体验是默认入口，导航和文件 tab 使用细线区分选中状态，立体感集中在品牌标记与运行键。
- 文档首页展示 HTML 到纸张的设备示意，提供浏览器、Node / CLI 两条接入路径。
- 编辑区与预览区是独立面板；纸张设置按需展开，连续纸张预览支持上一页、下一页、页码跳转和整页缩放。页码、缩放和诊断计数集中在底部阅读栏。
- 窄屏将 HTML／网址与编辑／预览放在同一条工具栏，优先展示预览。桌面控件保持紧凑，触屏使用至少 44px 的操作高度；保留键盘导航、焦点标记和文字状态。

实现只使用现有 TypeScript、CSS 和原生表单控件；文档代码位于 `docs/`。`pnpm test:docs` 从独立发布产物验收分页、导航、窄屏、代码复制和匹配安装包。
