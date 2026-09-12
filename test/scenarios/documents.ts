import type { PaginatedViewRequest, RenderOptions } from '../../src/index.js'

// Synthetic business data: stable row IDs make omissions and duplication observable.
const logo = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="96" height="32"><rect width="96" height="32" rx="4" fill="#164e63"/><text x="8" y="22" font-family="sans-serif" font-size="16" fill="white">ACME</text></svg>')
const css = `@page{size:A4;margin:16mm}body{font:13px/1.5 sans-serif;color:#173344}
  h1{font-size:24px;margin:0 0 4mm}h2{font-size:18px}p{margin:0 0 3mm}
  table{width:100%;border-collapse:collapse}th,td{border:1px solid #9badb5;padding:5px;text-align:left}
  thead{background:#e8f0f4}tfoot{font-weight:bold}img{max-width:100%;height:auto}
  section{border-left:2px solid #9badb5;border-top:1px solid #9badb5}
  [data-pageweft-footer]{font-size:10px;justify-content:center}`
const rowIds = Array.from({ length: 64 }, (_, i) => `SKU-${String(i + 1).padStart(3, '0')}-END`)
const invoice: PaginatedViewRequest & { source: string } = {
  source: `<h1 id="invoice">采购发票 / Purchase invoice</h1><p>INV-2026-0912 · Buyer: Example Lab</p>
    <img src="${logo}" width="96" height="32" alt="ACME logo"><p>Currency: CNY · Payment: 30 days</p>
    <table><thead><tr><th>Item</th><th>Description</th><th>Qty</th><th>Amount</th></tr></thead><tbody>
    ${rowIds.map((id, i) => `<tr><td>${id}</td><td>实验耗材 / Lab supplies ${i + 1}</td><td>2</td><td>25.00</td></tr>`).join('')}
    </tbody><tfoot><tr><td colspan="3">INVOICE-TOTAL</td><td>1600.00</td></tr></tfoot></table>
    <p>DELIVERY-END · 检查数量后签收。</p>`, css, outline: true
}
const report: PaginatedViewRequest & { source: string } = {
  source: `<div id="cover"><h1 id="title">实验报告 / Research report</h1><p>REPORT-COVER · September 2026</p></div>
    <nav id="contents"></nav><article id="chapter"><h1 id="findings">研究结论 / Findings</h1>
    <p>FINDINGS-START · 样本结果保留原始测量单位。<a role="doc-noteref" href="#method-note">1</a></p>
    <p>本报告包含正文、方法脚注和横向数据附表。This is a synthetic validation document.</p>
    <aside id="method-note" role="doc-footnote">METHOD-NOTE · Synthetic observations, not clinical evidence.</aside></article>
    <article id="appendix"><h1 id="data">横向附表 / Measurements</h1><table><thead><tr><th>Sample</th><th>Before</th><th>After</th><th>Review</th></tr></thead><tbody>
    ${Array.from({ length: 12 }, (_, i) => `<tr><td>SAMPLE-${i + 1}-END</td><td>${i + 10}</td><td>${i + 12}</td><td>Reviewed / 已核对</td></tr>`).join('')}
    </tbody></table><p>REPORT-END</p></article>`,
  css: css + '@page{size:A5;margin:15mm}@page wide{size:A4 landscape;margin:18mm}#appendix{page:wide}',
  toc: { container: '#contents' }, outline: true,
  sections: [{ from: '#cover', numbering: false }, { from: '#contents', numbering: { style: 'lower-roman', start: 1 } },
    { from: '#chapter', numbering: { start: 1 } }, { from: '#appendix', numbering: { prefix: 'A-', start: 1 } }],
  pageTemplate: { footer: '<span data-pageweft-page></span>' }
}
const dashboard: PaginatedViewRequest & { source: string } = {
  source: `<h1 id="dashboard">Awaiting data</h1><p id="status">DASHBOARD-PENDING</p><canvas width="320" height="120"></canvas>
    <label>Reviewer <input value="unassigned"></label><table><thead><tr><th>Team</th><th>Expense</th></tr></thead><tbody></tbody></table>
    <script>window.preparations=(window.preparations||0)+1;
    setTimeout(()=>{document.querySelector('h1').textContent='Expense dashboard run '+window.preparations;
    document.querySelector('#status').textContent='DASHBOARD-READY';document.querySelector('input').value='Reviewed by Alex';
    document.querySelector('tbody').innerHTML=['Design','Research','Support'].map((team,i)=>'<tr><td>'+team+'</td><td>'+(i+1)*120+'</td></tr>').join('');
    const c=document.querySelector('canvas').getContext('2d');c.fillStyle='#164e63';c.fillRect(0,80,80,40);c.fillRect(100,40,80,80);c.fillRect(200,0,80,120);
    dispatchEvent(new Event('html2pdf:ready'));},20);</script>`, css, outline: true,
  pageTemplate: { footer: 'Expense review · <span data-pageweft-page></span>' }
}
export const usageScenarios: ReadonlyArray<{
  id: string; request: PaginatedViewRequest & { source: string }; options?: Omit<RenderOptions, 'signal'>
  markers: readonly string[]; minPages: number; labels?: readonly string[]
}> = [
  { id: 'invoice', request: invoice, markers: [...rowIds, 'INVOICE-TOTAL', 'DELIVERY-END'], minPages: 2 },
  { id: 'research-report', request: report, markers: ['REPORT-COVER', 'FINDINGS-START', 'METHOD-NOTE', 'REPORT-END', ...Array.from({ length: 12 }, (_, i) => `SAMPLE-${i + 1}-END`)], minPages: 4, labels: ['', 'i', '1', 'A-1'] },
  { id: 'expense-dashboard', request: dashboard, options: { scripts: { enabled: true, ready: 'signal', timeoutMs: 3000 } }, markers: ['DASHBOARD-READY'], minPages: 1 }
]
