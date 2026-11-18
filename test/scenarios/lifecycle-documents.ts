import { usageScenarios } from './documents.js'
import electricityData from '../../docs/src/playground/samples/electricity-data.js'

export const invoice = usageScenarios[0]!.request
export const invoiceMarkers = usageScenarios[0]!.markers
export const invoiceWithLogo = (url: string) => ({ ...invoice, source: invoice.source.replace(/src="[^"]+"/, `src="${url}"`) })

// A record-per-page audit appendix makes the full 120-observation snapshot a long document.
// Keep the source values unchanged; visible IDs let PDF extraction detect missing/duplicate records.
export const observationMarkers = electricityData.rows.map(row => `OBS-${row[1]}-${row[4]}-END`)
export const electricityAppendix = `<section class="energy-chapter"><h2>逐条观测复核附录</h2>
  <p>120 条年度观测，每页一条。下表保留下载快照中的字段名与原始值，供逐条复核。</p></section>` +
  electricityData.rows.map((row, index) => `<article class="energy-chapter"><h3>${row[2]} · ${row[4]}</h3>
    <p>${observationMarkers[index]}</p><p>ISO: ${row[1]} · Region: ${row[0]}</p>
    <table><thead><tr><th>Source field</th><th>Snapshot value</th></tr></thead><tbody>
    ${electricityData.columns.slice(5).map((column, i) => `<tr><td>${column}</td><td>${row[i + 5]}</td></tr>`).join('')}
    </tbody></table><p class="source">Our World in Data / Ember / Energy Institute · Snapshot ${electricityData.retrieved}</p></article>`).join('')

// Synthetic service response. The acceptance server sends this over an actual HTTP connection.
export const expenses = [
  { team: 'Design', amount: 120, marker: 'EXP-DESIGN-120' },
  { team: 'Research', amount: 240, marker: 'EXP-RESEARCH-240' },
  { team: 'Support', amount: 360, marker: 'EXP-SUPPORT-360' }
]
export const expenseDashboard = (url: string) => ({
  css: invoice.css ?? '',
  outline: true,
  source: `<h1 id="dashboard">Monthly expense review</h1><p id="status">DATA-PENDING</p>
    <canvas width="320" height="120"></canvas><p>Reviewer <input value="unassigned"></p>
    <table><thead><tr><th>Team</th><th>Amount</th><th>Record</th></tr></thead><tbody></tbody></table>
    <script>
    window.preparations = (window.preparations || 0) + 1;
    (async () => {
      const response = await fetch(${JSON.stringify(url)});
      if (!response.ok) throw new Error('Expense service HTTP ' + response.status);
      const rows = await response.json();
      document.querySelector('tbody').innerHTML = rows.map(row =>
        '<tr><td>' + row.team + '</td><td>' + row.amount + '</td><td>' + row.marker + '</td></tr>').join('');
      const context = document.querySelector('canvas').getContext('2d');
      context.fillStyle = '#164e63';
      rows.forEach((row, index) => context.fillRect(index * 100, 120 - row.amount / 3, 80, row.amount / 3));
      document.querySelector('input').value = 'Reviewed by Alex';
      document.querySelector('#status').textContent = 'DATA-READY / RUN-' + window.preparations;
      dispatchEvent(new Event('html2pdf:ready'));
    })();
    </script>`
})
