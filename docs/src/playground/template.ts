const icon = (path: string) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${path}</svg>`
const arrow = icon('<path d="M7 17 17 7M7 7h10v10"/>')
const play = icon('<path d="m8 5 11 7-11 7Z" fill="currentColor" stroke="none"/>')
const reset = icon('<path d="M3 10a9 9 0 1 1 2 8M3 4v6h6"/>')

export const playgroundTemplate = `
<div class="pg-body">
  <aside class="pg-sidebar" aria-label="示例文档">
    <div class="pg-library-title"><h2>示例文档</h2></div>
    <input data-search type="search" placeholder="搜索文档或功能" aria-label="搜索文档或功能">
    <div data-examples class="pg-example-list"></div><p data-no-examples hidden role="status">没有匹配的示例</p>
    <div class="pg-sidebar-note"><h3>从示例开始</h3><p>选择一份文档，编辑 HTML 与样式，生成自己的预览。</p><a hidden href="#/docs/recipes">查看功能说明 ${arrow}</a></div>
    <a hidden class="pg-sidebar-guide" href="#/docs/getting-started">安装与快速接入 ${arrow}</a>
  </aside>
  <div class="pg-main">
    <div class="pg-heading">
      <div class="pg-document-title"><h1 data-example-title>在线体验</h1><p data-hint></p></div>
      <h1 class="pg-url-title">网页转文档</h1>
      <label class="pg-sample"><select data-example aria-label="选择示例"></select></label>
      <div class="pg-actions"><button data-open-code type="button">接入项目</button><button data-cancel type="button" disabled>取消</button><button data-run class="pg-primary" type="button">${play}<span data-run-label>生成预览</span><kbd>⌘ ↵</kbd></button></div>
    </div>
    <div class="pg-toolbar"><div class="pg-input-mode" aria-label="输入方式"><button type="button" data-input-mode="html" aria-pressed="true">HTML</button><button type="button" data-input-mode="url" aria-pressed="false">网址</button></div>
      <div class="pg-mobile-switch" aria-label="工作区视图"><button type="button" data-mobile="editor" aria-pressed="false">编辑</button><button type="button" data-mobile="result" aria-pressed="true">预览</button></div>
      <span class="pg-local-note">在浏览器内排版与预览</span>
    </div>
    <form data-url-form class="pg-url-form" hidden><label><input data-url type="url" required placeholder="粘贴网页网址，按 Enter 加载" aria-label="网页网址"></label><button type="submit" class="pg-primary" data-load-url>加载并预览</button><p data-url-note>读取公开网页与样式表</p><button type="button" data-edit-import hidden>编辑导入的 HTML →</button></form>
    <div class="pg-url-empty"><strong>把网页变成可翻阅的文档</strong><p>输入公开网址，点击「加载并预览」。</p></div>
    <div class="pg-workspace">
      <section class="pg-editor" aria-label="文档输入">
        <div class="pg-panelbar"><div class="pg-tabs" role="tablist" aria-label="源文件" data-tabs="source">
          <button type="button" role="tab" id="pg-html-tab" aria-controls="pg-html-panel" aria-selected="true">index.html</button>
          <button type="button" role="tab" id="pg-css-tab" aria-controls="pg-css-panel" aria-selected="false" tabindex="-1">styles.css</button>
        </div><button class="pg-icon-button" data-reset type="button" aria-label="恢复示例" title="恢复当前示例">${reset}</button></div>
        <div class="pg-source-panel" id="pg-html-panel" role="tabpanel" aria-labelledby="pg-html-tab"><pre data-lines="html" aria-hidden="true"></pre><textarea data-html wrap="off" spellcheck="false" aria-label="HTML 内容"></textarea></div>
        <div class="pg-source-panel" id="pg-css-panel" role="tabpanel" aria-labelledby="pg-css-tab" hidden><pre data-lines="css" aria-hidden="true"></pre><textarea data-css wrap="off" spellcheck="false" aria-label="文档样式 CSS"></textarea></div>
        <footer class="pg-editor-footer"><span data-dirty>已同步预览</span><kbd>⌘ / Ctrl + Enter 预览</kbd></footer>
      </section>
      <section class="pg-result" aria-label="文档预览">
        <div class="pg-panelbar"><div class="pg-tabs" role="tablist" aria-label="输出内容" data-tabs="output">
          <button type="button" role="tab" id="pg-preview-tab" aria-controls="pg-preview-panel" aria-selected="true">预览</button><button type="button" role="tab" id="pg-report-tab" aria-controls="pg-report-panel" aria-selected="false" tabindex="-1">诊断报告</button>
        </div><div class="pg-preview-actions"><details class="pg-settings"><summary aria-label="页面设置"><span data-paper-summary>A4 · 18 mm</span><span aria-hidden="true">⌄</span></summary><div class="pg-paper-settings" aria-label="页面设置">
          <label>纸张<select data-format aria-label="纸张"><option>A4</option><option>A5</option><option>Letter</option><option>Legal</option></select></label>
          <label>边距<span class="pg-number"><input data-margin aria-label="页边距（mm）" type="number" min="0" max="50" step="1" value="18"><span>mm</span></span></label>
          <label class="pg-check"><input data-landscape type="checkbox">横向</label><label class="pg-check"><input data-toc type="checkbox">目录</label>
          <label class="pg-wide-setting">超大内容<select data-oversize aria-label="超大内容处理"><option value="scale">按比例缩小</option><option value="error">报错并停止</option><option value="overflow">保留溢出</option></select></label>
        <button type="button" data-apply-settings>应用并预览</button></div></details><button data-focus-preview type="button" aria-pressed="false">展开预览</button></div></div>
        <div id="pg-preview-panel" class="pg-preview-panel" role="tabpanel" aria-labelledby="pg-preview-tab"><div class="pg-preview-scroll"><div data-preview></div></div></div>
        <div id="pg-report-panel" class="pg-report-panel" role="tabpanel" aria-labelledby="pg-report-tab" tabindex="0" hidden><p>本次排版的完整诊断报告</p><pre data-report>运行后显示报告。</pre></div>
        <div class="pg-reader-bar"><div class="pg-page-nav" aria-label="预览翻页"><button type="button" data-page-previous aria-label="上一页" disabled>‹</button><label><input data-page-current type="number" min="1" value="1" aria-label="当前页" disabled><span>/ <b data-page-total>—</b></span></label><button type="button" data-page-next aria-label="下一页" disabled>›</button></div><label class="pg-zoom"><select data-zoom aria-label="预览缩放"><option value="fit">适应宽度</option><option value="page">整页</option><option value="0.5">50%</option><option value="0.75">75%</option><option value="1">100%</option></select></label><div class="pg-metrics" aria-label="本次排版信息"><span><b data-pages>—</b> 页</span><span><b data-duration>—</b></span><span>警告 <b data-warnings>—</b></span><span>纵向溢出 <b data-overflow>—</b></span></div></div>
      </section>
    </div>
    <footer class="pg-statusbar"><p data-status role="status" aria-live="polite">准备示例…</p><span>Chrome / Edge 120+<span class="pg-status-detail" data-script-status> · 输入脚本默认不执行</span></span></footer>
  </div>
</div>
<dialog class="pg-code-dialog" aria-labelledby="pg-code-title">
  <div class="pg-dialog-heading"><div><h2 id="pg-code-title">接入项目</h2><p>使用当前编辑内容生成可运行代码。</p></div><button data-close-code class="pg-icon-button" type="button" aria-label="关闭接入代码">${icon('<path d="m6 6 12 12M6 18 18 6"/>')}</button></div>
  <div class="pg-code-actions"><label>运行环境<select data-target><option value="browser">浏览器预览</option><option value="node">Node PDF 导出</option></select></label><a hidden href="#/docs/getting-started">安装指南 ${arrow}</a></div>
  <p data-code-note class="pg-hint"></p><textarea data-code readonly spellcheck="false" aria-label="接入代码"></textarea>
  <footer class="pg-dialog-footer"><p data-copy-status role="status">代码使用当前编辑内容。</p><div class="pg-actions"><button data-download type="button">下载代码</button><button data-copy class="pg-primary" type="button">复制代码</button></div></footer>
</dialog>`
