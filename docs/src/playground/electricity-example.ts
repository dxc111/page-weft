import data from './samples/electricity-data.js'
import type { PlaygroundExample } from './examples.js'

const column = (key: string) => data.columns.indexOf(key)
const value = (row: (string | number)[], key: string) => Number(row[column(key)])
const format = (n: number, digits = 1) => n.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits })
const latest = data.rows.filter(row => row[4] === 2024)
const history = (iso: string | number) => data.rows.filter(row => row[1] === iso)
const escape = (text: string | number) => String(text).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('"', '&quot;')
const cell = (text: string, attrs = '') => `<td ${attrs}>${text}</td>`
const numeric = (row: (string | number)[], key: string, digits = 1) => cell(format(value(row, key), digits), `class="num" data-value="${value(row, key)}"`)
const sources = `<p class="source">数据：<a href="${data.source}">Our World in Data · Electricity mix</a>；底层来源为 Ember、Energy Institute。2020–2024 年快照，提取于 ${data.retrieved}。<a href="${data.codebook}">指标定义与来源</a>。地区分组仅用于本表展示。</p>`
const spark = (row: (string | number)[]) => {
  const values = history(row[1]!).map(r => value(r, 'low_carbon_share_elec'))
  const points = values.map((v, i) => `${4 + i * 27},${27 - v * .23}`).join(' ')
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="116" height="32" viewBox="0 0 116 32"><path d="M4 27H112" stroke="#cbd5e1"/><polyline points="${points}" fill="none" stroke="#147d70" stroke-width="2.5"/>${values.map((v,i)=>`<circle cx="${4+i*27}" cy="${27-v*.23}" r="2" fill="#147d70"/>`).join('')}</svg>`
  return `<img width="116" height="32" alt="${escape(row[2]!)}低碳占比趋势：${values.map(n=>format(n)).join('、')}%" src="data:image/svg+xml,${encodeURIComponent(svg)}">`
}
const matrixRows = latest.map((row, i) => {
  const group = row[0]!, groupRows = latest.filter(r => r[0] === group).length
  const region = latest[i-1]?.[0] === group ? '' : cell(escape(group), `class="region" rowspan="${groupRows}"`)
  const clean = value(row, 'low_carbon_share_elec')
  return `<tr data-record="mix-${row[1]}-2024" class="${i%2 ? 'stripe' : ''}">${region}${cell(`<strong>${row[2]}</strong><small>${row[3]}</small>`)}${numeric(row,'electricity_generation')}${['coal_share_elec','gas_share_elec','nuclear_share_elec','hydro_share_elec','wind_share_elec','solar_share_elec'].map(key=>numeric(row,key)).join('')}${cell(`<b>${format(clean)}%</b><span class="bar"><i style="width:${clean}%"></i></span>`, `class="num heat" style="background:hsl(166 42% ${97-clean*.16}%)"`)}</tr>`
}).join('\n')
const trendRows = latest.filter((_,i)=>i%2===0).map(row => history(row[1]!).map((r,i) => {
  const delta = value(r,'low_carbon_share_elec') - value(history(row[1]!)[0]!, 'low_carbon_share_elec')
  return `<tr data-record="trend-${r[1]}-${r[4]}" class="${i%2 ? 'stripe' : ''}">${i===0 ? cell(`<strong>${r[2]}</strong><small>${r[3]}</small>${spark(row)}`, 'rowspan="5" class="country"') : ''}${cell(String(r[4]))}${numeric(r,'electricity_generation')}${numeric(r,'renewables_share_elec')}${numeric(r,'nuclear_share_elec')}${cell(`${delta>=0?'+':''}${format(delta)}`,`class="num ${delta>=0?'up':'down'}"`)}${numeric(r,'carbon_intensity_elec')}</tr>`
}).join('\n')).join('\n')
const definitions = [
  ['发电量', 'electricity_generation', 'TWh', '统计当年生产的电力。它与终端用电量、一次能源消费量不同，不能混用。'],
  ['可再生电力占比', 'renewables_share_elec', '%', '可再生来源发电量占总发电量的比例；除了风、光、水，还包括生物能源等来源。'],
  ['核电占比', 'nuclear_share_elec', '%', '核电是低碳来源，但不属于可再生能源。不要把两个分类当成同义词。'],
  ['低碳电力占比', 'low_carbon_share_elec', '%', '包括核电和可再生来源；本报告直接使用源数据字段，避免用已四舍五入的值重新求和。'],
  ['电力碳强度', 'carbon_intensity_elec', 'gCO₂e/kWh', '每千瓦时发电对应的温室气体排放强度。单位中的 CO₂e 表示二氧化碳当量。'],
  ['人均电力需求', 'electricity_demand_per_capita', 'kWh/人', '总电力需求除以人口；跨经济体比较时需要留意统计口径和人口来源。']
]
const methodologyRows = definitions.map(([title,key,unit,note],i) => `<tr data-record="method-${key}">${i===0 ? cell('<strong>指标口径与复核</strong><p>同一套数据在多种表格结构中保持一致。</p>', 'rowspan="6" class="region"') : ''}${cell(`<h3>${title}</h3><code>${key}</code><p>${note}</p><ul><li>保留原始精度用于计算，显示时再统一取整。</li><li>缺失值应显示为“—”，本次选取的 120 条记录中这些指标没有缺失。</li><li>百分比变化与百分点变化分别标注。</li></ul><table class="nested"><thead><tr><th>2024 年样本</th><th>${unit}</th></tr></thead><tbody>${[latest[0]!,latest[7]!,latest[21]!].map(r=>`<tr>${cell(escape(r[2]!))}${numeric(r,key!)}</tr>`).join('')}</tbody></table><p class="note">表内注：这些数值来自同一份下载快照，不作为趋势或因果关系的单独证据。</p>`)}${cell(`<b class="badge">${unit}</b><p>字段 ${i+1} / 6</p><p><a href="${data.codebook}">查看指标说明 ↗</a></p>`, 'class="unit"')}</tr>`).join('\n')

export const electricityTables = {
  matrix: `<table class="matrix"><caption>表 1 · 2024 年电力来源结构</caption><colgroup><col style="width:7%"><col style="width:19%"><col style="width:11%">${'<col style="width:8%">'.repeat(6)}<col style="width:15%"></colgroup><thead><tr><th rowspan="2">地区</th><th rowspan="2">经济体</th><th rowspan="2">发电量<br>TWh</th><th colspan="2" class="fossil">化石来源占比 / %</th><th colspan="4" class="clean">部分低碳来源占比 / %</th><th rowspan="2">低碳占比</th></tr><tr><th>煤炭</th><th>天然气</th><th>核电</th><th>水电</th><th>风电</th><th>太阳能</th></tr></thead><tbody>${matrixRows}</tbody><tfoot><tr><td colspan="2">24 个样本发电量合计</td><td class="num">${format(latest.reduce((sum,r)=>sum+value(r,'electricity_generation'),0))}</td><td colspan="7">选列并非完整能源分类，煤、气、核、水、风、光占比不要求加总为 100%。</td></tr></tfoot></table>`,
  trend: `<table class="trend"><caption>表 2 · 12 个选定经济体，2020–2024 年</caption><colgroup><col style="width:25%">${'<col style="width:12.5%">'.repeat(6)}</colgroup><thead><tr><th rowspan="2">经济体与低碳趋势</th><th rowspan="2">年份</th><th rowspan="2">发电量<br>TWh</th><th colspan="2">来源占比 / %</th><th rowspan="2">低碳变化<br>较 2020 / pp</th><th rowspan="2">碳强度<br>gCO₂e/kWh</th></tr><tr><th>可再生</th><th>核电</th></tr></thead><tbody>${trendRows}</tbody><tfoot><tr><td colspan="7">折线使用固定的 0–100% 纵轴；变化列为本报告计算，单位是百分点（pp），不是增长率。</td></tr></tfoot></table>`,
  methodology: `<table class="methodology"><caption>表 3 · 指标字典与样本核对</caption><colgroup><col style="width:18%"><col style="width:65%"><col style="width:17%"></colgroup><thead><tr><th>复核项目</th><th>定义、说明与嵌套样本</th><th>单位与来源</th></tr></thead><tbody>${methodologyRows}</tbody></table>`
}

export const electricityCss = `
@page { size:A4; margin:18mm; @top-left {content:"ENERGY / DATA REVIEW";font:9px sans-serif;color:#62758a} @bottom-right {content:counter(page);font:10px sans-serif;color:#62758a} }
@page energy-wide { size:A4 landscape; margin:17mm; }
body {font:13px/1.6 "PingFang SC","Noto Sans CJK SC",Arial,sans-serif;color:#193147}
.energy-wide {page:energy-wide} .energy-chapter {break-before:page}
h1 {font-size:30px;line-height:1.3;margin:14px 0;color:#113d52} h2 {font-size:22px;margin:0 0 12px} h3 {font-size:14px;margin:0 0 6px}
.eyebrow {font-size:10px;letter-spacing:2px;color:#147d70} .intro {max-width:760px;color:#4d6378;margin-bottom:22px}
table {width:100%;table-layout:fixed;border-collapse:collapse;font-size:11px;line-height:1.55}
caption {caption-side:top;text-align:left;font-size:13px;font-weight:600;margin-bottom:9px;color:#23465b}
th,td {border:1px solid #c8d4df;padding:9px 8px;vertical-align:top;overflow-wrap:anywhere}
th {background:#183d53;color:white;text-align:center;font-weight:600;padding:9px 5px}
thead tr+tr th {background:#e4edf3;color:#28465a}.fossil{background:#77503b}.clean{background:#166c66}
.stripe td {background:#f4f8fb}.region {background:#e5eef4!important;font-weight:600;color:#29536b;vertical-align:middle}
.num {text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap}small {display:block;color:#62758a;font-size:10px;line-height:1.4;margin-top:3px}
tfoot td {background:#e5eef4;font-weight:600;border-top:2px solid #617d91}.matrix tbody td{padding-top:14px;padding-bottom:14px}
.bar {display:block;background:#d9e8e3;height:5px;margin-top:8px}.bar i{display:block;background:#18816e;height:5px}
.country {vertical-align:middle}.country img{display:block;width:116px;max-width:100%;height:auto;margin-top:12px}
.up{color:#087b69;font-weight:600}.down{color:#b34e48;font-weight:600}.unit{text-align:center;background:#f4f8fb}
.badge{display:inline-block;background:#e2ecef;color:#244b5f;padding:3px 7px;border-radius:4px;font-size:10px}
.nested{margin:12px 0;font-size:11px}.nested th{background:#e7f1ef;color:#205c57}.nested td{padding:6px 8px}
.methodology p{margin:8px 0}.methodology li{margin:7px 0}.methodology code{font-size:10px;color:#6c5379}
ul{padding-left:20px}.note{font-size:10px;color:#687e8d;border-left:3px solid #dbab63;padding-left:8px}
a{color:#137c74;text-decoration:none}.source{font-size:10px;line-height:1.6;color:#657889;margin:15px 0}
`
export const electricityExample: PlaygroundExample = {
  id:'electricity',title:'全球电力结构数据报告',summary:'OWID 真实数据 · 复杂表格',category:'业务文档',
  features:['真实数据','多级表头','跨页合并','条件着色','趋势图','嵌套表格','混合纸张'],
  description:'24 个经济体的 120 条年度观测。包含多级表头、地区合并、60 行趋势表、彩色数据条与表内指标字典；下载快照、指标定义和计算口径均可追溯。',
  request:{source:`<section class="energy-wide"><p class="eyebrow">OPEN DATA / ELECTRICITY / 2024</p><h1>全球电力结构数据报告</h1><p class="intro">24 个经济体 · 2020–2024 年。先比较电力结构，再查看年度变化，最后核对指标口径。颜色和趋势图均来自真实数值。</p>${electricityTables.matrix}${sources}</section><section class="energy-chapter"><h2>五年变化与电力碳强度</h2>${electricityTables.trend}${sources}</section><section class="energy-chapter"><h2>指标口径与样本复核</h2>${electricityTables.methodology}${sources}</section>`,css:electricityCss,resourceMode:'error'}
}
