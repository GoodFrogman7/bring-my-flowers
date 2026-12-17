// Render only run metadata and aggregate synthetic counts. No file links,
// question text, case records, raw exceptions, or live shop information.
const esc=str=>String(str).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
export function renderReport(r){
  const rows=r.daily.map(d=>'<tr>'+[d.date,d.expected,d.actual,d.paired,d.adjustments,d.renewals,d.recognized+'/'+d.messages,d.feedback,d.issues]
    .map(x=>'<td>'+esc(x)+'</td>').join('')+'</tr>').join('');
  const failures=r.failures.map(f=>'<li>'+esc(f)+'</li>').join('');
  return page(r,rows,failures);
}
function page(r,rows,failures) {
  const sum=key=>r.daily.reduce((n,d)=>n+d[key],0);
  const stats=r.score;
  const passed=r.checks.filter(c=>c.passed).length;
  const messages=sum('messages'),known=sum('recognized');
  const unclear=r.daily.flatMap(d=>d.unclear);
  const pending=[...new Set(unclear)].map(type=>esc(type)+': '+unclear.filter(t=>t===type).length).join(' · ');
  const totalChecks=new Map();
  for (const check of r.checks){
    const c=totalChecks.get(check.name)??{passes:0,runs:0};
    c.runs++;
    if(check.passed)c.passes++;
    totalChecks.set(check.name,c);
  }
  const list=[...totalChecks].map(([name,c])=>'<li>'+esc(name)+' <b>'+c.passes+'/'+c.runs+'</b></li>').join('');
  const models=r.model?.cases.map(c=>'<li>'+esc(c.id.replaceAll('-',' '))+' <b>'+(c.passed?'Pass':'Check')+' · '+c.latencyMs+' ms</b></li>').join('');
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<title>Daylist · Synthetic pilot · Seed ${r.seed}</title>
<style>
*{box-sizing:border-box}body{margin:0;color:#173831;background:#f5f5ec;font:15px/1.5 "Segoe UI",sans-serif}
main,header div{max-width:1120px;width:94%;margin:auto}main{padding-bottom:40px}
header{background:#103b34;color:#fff}header div,.bar{display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap}
header div{padding:17px 0;font-size:20px;letter-spacing:-.3px}header span,.status{font-size:12px;letter-spacing:1px;text-transform:uppercase;font-weight:bold}
header span{color:#e3efac}h1{font:normal clamp(30px,5vw,52px)/1.1 Georgia,serif;letter-spacing:-1px;margin:28px 0 12px}
h2{font-size:20px;letter-spacing:-.5px;margin:0 0 8px}p{margin:7px 0}p,small,th{color:#50655e}small{font-size:13px}
.status{border-radius:6px;padding:7px 12px;background:#dceddf;color:#145138}.amber{background:#ffe6ad;color:#743603}.red{color:#8a2512;background:#ffe1d5}
section,article,.cards{padding:20px;border-radius:14px;border:1px solid #dde4d7;background:#fff;margin:16px 0}
.cards,.pair{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:16px}
.cards strong{display:block;color:#0e5849;font:normal clamp(24px,3vw,34px) Georgia,serif;margin:4px 0}
.pair{grid-template-columns:1fr 1fr}.pair article{margin:0}.scroll{overflow:auto}
table{width:100%;border-collapse:collapse;font-size:14px;white-space:nowrap;font-variant-numeric:tabular-nums}
th,td{text-align:right;padding:10px 11px;border-bottom:1px solid #e0e5da}th:first-child,td:first-child{text-align:left}
th{font-weight:600;background:#f2f7ef}summary{cursor:pointer;font-weight:600;padding:9px 0}
li{margin:4px 0}li b{float:right}ul{padding-left:18px}details{border-top:1px solid #e0e5da;margin-top:12px}
@media(max-width:730px){.cards{grid-template-columns:1fr 1fr}.pair{grid-template-columns:1fr}section,article,.cards{padding:14px}}
</style></head><body><header><div><b>Daylist</b><span>Simulation only · Seed ${r.seed}</span></div></header>
<main><div class="bar"><h1>Ten days of dispatch</h1><span class="status ${failures?'red':!r.suites?'amber':''}">${failures?'Review failures':r.suites?'Checks passed':'Quick run'}</span></div>
<p>Fictional calendar · ${esc(r.daily[0].date)} – ${esc(r.daily.at(-1).date)} · India time · ${r.subscribers} subscriber records (${r.active} active, ${r.held} held, ${r.closed} closed).</p>
<div class="cards">
<div>Plan ID matches<strong>${stats.paired} / ${stats.referenceRows}</strong><small>${stats.draftRows} generated stops</small></div>
<div>Ten-day checks<strong>${passed} / ${r.checks.length}</strong><small>Includes fault injection</small></div>
<div>Staff notes classified<strong>${known} / ${messages}</strong><small>${unclear.length} unclear · review required</small></div>
<div>Local AI checks<strong>${r.model?r.model.passed+' / '+r.model.total:'Not run'}</strong><small>${esc(r.model?.model??'Separate optional pass')}</small></div>
</div>
<section><h2>Operating calendar</h2><div class="scroll" tabindex="0"><table><thead><tr>
<th>Service date</th><th>Expected</th><th>Planned</th><th>Paired</th><th>Changes</th><th>Renewals</th><th>Notes</th><th>Feedback IDs</th><th>Fails</th>
</tr></thead><tbody>${rows}</tbody></table></div>
<p>Paired = unique matching IDs. Changes include scripted skips, dated holds, orders and late cancellations. Renewals are candidates that day, not unique contacts. Notes compare expected classifications; even correct matches need review.</p>
${failures?'<h2>Investigate</h2><ul>'+failures+'</ul>':''}</section>
<div class="pair"><article><h2>Plan and payment controls</h2>
<p>${stats.uniqueIdOverlapPct}% ID overlap on the synthetic schedule. ${stats.comparableCollect} paired collection values compared, ${stats.differingCollect} differed and ${stats.unknownCollect} were unknown.</p>
<p>Each day also injected one address and collection error into a separate comparison. Feedback included a ₹100 short amount and a blank. The test harness observed ${sum('short')} differences; ${sum('absent')} intentionally missing values were excluded using fixture labels. This is not automated receipt verification.</p></article>
<article><h2>Where a person still matters</h2>
<p>Unclear notes by intended topic: ${pending||'none'}. These are repeated language patterns with varied customer IDs, not independent conversations or a model benchmark.</p>
<p>Operator decisions are scripted. No staff time, real deliveries, verified receipts, customer retention or revenue measured. No real WhatsApp traffic or payment processor was used.</p></article></div>
<section><h2>Verification</h2>
<p>${r.suites?esc(r.suites.passed)+' regression tests passed · '+r.suites.failed+' failed · '+r.suites.skipped+' skipped.':'Quick run: full regression suite not requested.'} The ten-day replay uses the real import, review, scheduling and workbook code. The optional AI pass uses a separate small, fictional dataset and includes deterministic guards.</p>
<details><summary>Checks by category</summary><ul>${list}</ul></details>
${models?'<details><summary>Model case results and latency</summary><ul>'+models+'</ul></details>':''}</section>
<small>Local synthetic run · ${esc(r.generated)} · Not a live pilot or a customer testimonial.</small></main></body></html>`;
}
