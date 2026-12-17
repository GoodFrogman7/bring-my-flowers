/** Combine *synthetic* run summaries locally. No live app, PII, DB or arbitrary file inputs. */
import {mkdirSync,readFileSync,writeFileSync,mkdtempSync} from 'node:fs';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';

const [baseId,replayId,scaleId,probeId,challengeId,finalId]=process.argv.slice(2);
function read(id,filename='report.json'){
  assert(/^(?:synthetic|run)-[0-9]+-[a-zA-Z0-9]{6}$/.test(id),'Use a local synthetic run folder name');
  const dir=join('.pilot',id.startsWith('run-')?'accuracy':'rehearsals',id);
  const doc=JSON.parse(readFileSync(join(dir,filename),'utf8'));
  const rows=Array.isArray(doc)?doc:[doc];
  assert(rows.length>0 && rows.every(r=>r.synthetic===true),'Synthetic reports only');
  return doc;
}
const before=read(baseId),after=read(replayId),stress=read(scaleId);
const original=read(probeId,'language.json'),firstAttempt=read(challengeId,'language.json'),probe=read(finalId,'language.json');
assert.notEqual(challengeId,finalId);
assert.equal(firstAttempt.model,probe.model);
assert.deepEqual(firstAttempt.cases.map(c=>[c.split,c.question,c.target]),probe.cases.map(c=>[c.split,c.question,c.target]));
const calendars=read(finalId,'sweep.json'),main=read(finalId);
assert.equal(before.inputHash,after.inputHash);
assert.notEqual(after.seed,stress.seed);
for(const f of ['scripts/accuracy.ts','scripts/accuracy-fixtures.ts']){
  assert.equal(before.sourceHashes[f],after.sourceHashes[f]);
  assert.equal(after.sourceHashes[f],stress.sourceHashes[f]);
}
assert.deepEqual(after.sourceHashes,stress.sourceHashes);
assert.equal(new Set(calendars.map(r=>r.seed)).size,calendars.length);
assert.equal(original.model,probe.model);
assert.deepEqual(original.cases.map(c=>[c.question,c.target]),probe.cases.filter(c=>c.split==='discovery').map(c=>[c.question,c.target]));
const sum=(items,key)=>items.reduce((n,item)=>n+item[key],0);
const num=n=>n.toLocaleString('en-US');
const ratio=(a,b)=>num(a)+' / '+num(b);
const pct=(a,b)=>(a*100/b).toFixed(1)+'%';
const count=(rows,where)=>rows.filter(where).length;
const esc=s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
const diagnostics=probe.cases.filter(c=>c.split==='discovery');
const challenge=firstAttempt.cases.filter(c=>c.split==='challenge');
const rerun=probe.cases.filter(c=>c.split==='challenge');
const mistakes=probe.cases.filter(c=>!c.correct);
const days=calendars.flatMap(r=>r.daily);
const allChecks=calendars.flatMap(r=>r.checks);
const profiles=[...new Set(calendars.map(r=>r.profile))];
const scripts=Object.keys(stress.lanes).filter(name=>name.startsWith('generated/'));
const group=(doc,lane)=>Object.keys(doc.lanes).filter(k=>k.startsWith(lane+'/')).map(k=>doc.lanes[k]);
const score=rows=>ratio(sum(rows,'passed'),sum(rows,'tested'));
const matrix=(headers,rows)=>'<div class="flow"><table><thead><tr>'+headers.map(h=>'<th>'+esc(h)+'</th>').join('')+
  '</tr></thead><tbody>'+rows.map(row=>'<tr>'+row.map(cell=>'<td>'+esc(cell)+'</td>').join('')+'</tr>').join('')+'</tbody></table></div>';
const pair=(items,key)=>ratio(count(items,key),items.length);
const routeStats=(label,items)=>[label,items.length,pair(items,c=>c.guess===c.target),pair(items,c=>c.correct),
  pair(items.filter(c=>c.target==='unknown'),c=>c.correct)];
const langRows=[routeStats('Initial wording / before',original.cases),routeStats('Same wording / after',diagnostics),
  routeStats('Challenge / first attempt',challenge),...['en','hi','hinglish'].map(l=>routeStats('Challenge · '+l,challenge.filter(c=>c.lang===l))),
  routeStats('Challenge / regression only',rerun)];
const checksRatio=pair(allChecks,c=>c.passed);
const units=main.suites, model=main.model;
const profileRows=profiles.map(profile=>{
  const runs=calendars.filter(c=>c.profile===profile),list=runs.flatMap(r=>r.daily);
  return [profile,runs[0].subscribers,runs.length,list.length,ratio(sum(list,'paired'),sum(list,'expected')),
    sum(runs,'wrongStatuses'),sum(list,'issues')];
});
const totals=[['Original labels','Before','After'],...['note','ask','guard','generated'].map(k=>[k,score(group(before,k)),score(group(after,k))])];
const gap=count(challenge,c=>!c.correct);
const badges=[
  ['Fresh wording',ratio(challenge.length-gap,challenge.length),'tool choices, not delivery outcomes'],
  ['Planned stops',ratio(sum(days,'paired'),sum(days,'expected')),days.length+' simulated operating days'],
  ['Seeded stress',score(group(stress,'generated')),'10 families, not unique utterances'],
  ['Automated tests',ratio(units.passed,units.passed+units.failed+units.skipped),units.skipped+' skipped · '+units.failed+' failed']
];
const issues=[...new Set(calendars.flatMap(c=>c.failures))];
const sections=[];
function section(number,title,content){
  sections.push('<section><h2><em>'+number+'</em>'+title+'</h2>'+content+'</section>');
}
section('01','What happened on new wording?',
  '<p>The on-device model ('+esc(probe.model)+') picked a read-only view for every question in a diagnostic. The app column uses Daylist’s rules first, then that model output only when needed. A refusal is correct only for unsupported requests. This checks routing, not the quality of every word of the reply.</p>'+
  matrix(['Synthetic set','Questions','Model alone','App + model','Correct refusals'],langRows)+
  '<h3>First-attempt misses</h3>'+matrix(['Question','Expected','First reply type','Retest'],challenge.filter(c=>!c.correct)
    .map(c=>[c.question,c.target,c.tool,rerun.find(r=>r.question===c.question).tool]))+
  '<p>Same-author challenge, written after initial fixes. No human transcript, independent grader or representative sampling. The original set was used for development. The combined score includes deterministic tools, not just inference.</p>'+
  (mistakes.length?'<h3>Every remaining routing miss</h3>'+matrix(['Set','Question','Expected','Returned'],mistakes.map(c=>[c.split,c.question,c.target,c.tool])):'<p>No remaining routing misses on these inputs.</p>'));
section('02','What changed after finding failures?',
  matrix(totals[0],totals.slice(1))+
  '<p>Note: classify a staff message and preserve its original text and ID. Ask: check answer, selected customer, source or date as specified. Guard: decline unsupported receipts, actions and filters. Generated: fixed scenario families with varied IDs, amounts, column order and dates. The comparison uses the same input and scorer hashes.</p>'+
  '<p>Examples: an ID repeated across two areas no longer increases one area’s collection total. A malformed ID cannot select its valid prefix. A question about completed deliveries must not get a planned count. Active subscription balances are separate from inactive entries.</p>');
section('03','Does the calendar survive changes?',
  '<p>'+calendars.length+' ten-day calendars. Each reimports a fictional master into an isolated SQLite database, processes approved changes, reopens the database, generates Excel, compares it with a separately calculated plan, and reimports feedback. Each seed is a repeat of a profile, not a company.</p>'+
  matrix(['Profile','Accounts/run','Seeds','Days','Matched / expected','Status errors','Day issues'],profileRows)+
  '<p>Scenario checks: <b>'+checksRatio+'</b>. Repeated note templates: '+ratio(sum(days,'recognized'),sum(days,'messages'))+
  '. The plan and reference use the same assumed collection rule. Agreement cannot validate that business rule, a receipt or an actual delivery.</p>');
section('04','What did the stress run exercise?',
  '<p>Additional seed '+stress.seed+'. These are executions, not independent real-world examples. Some inputs repeat. No customer files were used. The same fixed language suite is not counted again here.</p>'+
  matrix(['Generated scenario','Passed','Failed'],scripts.map(k=>[k.split('/')[1],num(stress.lanes[k].passed),num(stress.lanes[k].tested-stress.lanes[k].passed)]))+
  '<p>The separate SQLite owner-assistant check ran '+ratio(model.passed,model.total)+' successfully, including guarded answers, at least one real local inference, simulated unavailability and read-only database checks.</p>');
section('05','What the evidence does not establish',
  '<p>No customer ran these tests. No measured revenue, delivered orders, verified cash receipts, operator time saved, retention or live deployments. Human verification remains necessary for dispatch and payment decisions. A synthetic replay cannot establish product–market fit.</p>'+
  '<p>Reproduce locally, with locked dependencies installed. No test needs WhatsApp or shop credentials.</p>'+
  '<pre>npm run test:accuracy -- --seed='+after.seed+' --cases='+after.size+
  '\nnpm run test:accuracy -- --seed='+stress.seed+' --cases='+stress.size+
  '\nnpm run sandbox:pilot -- --seed='+main.seed+' --calendars='+calendars.length+' --model --probe</pre>'+
  '<p>Comparison input SHA-256 · <code>'+after.inputHash+'</code></p>');
const css=`
*{box-sizing:border-box}body{margin:0;background:#f3f2e9;color:#1a322e;font:16px/1.55 "Segoe UI",Arial,sans-serif}
main{max-width:1060px;margin:auto;padding:38px 26px 80px}header{padding:34px;background:#103c36;border-radius:20px;color:#f8fff5}
small{letter-spacing:.12em;text-transform:uppercase;font-size:12px;font-weight:700}header small{color:#b9ed91}
h1{letter-spacing:-.048em;font:600 clamp(30px,4vw,46px)/1.12 "Segoe UI",Arial,sans-serif;margin:18px 0}
h2{font-size:24px;letter-spacing:-.03em;margin:0 0 18px}h3{font-size:17px}p{max-width:84ch;margin:12px 0}
header p{color:#e0ece4}.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:12px;margin:18px 0}
article,section{border:1px solid #d6dbce;padding:24px;background:#fffefa;border-radius:15px;margin:14px 0}
article{padding:18px;margin:0}article b{display:block;font-size:clamp(19px,2.1vw,24px);margin:4px 0;letter-spacing:-.04em}
article span{font-size:14px;color:#54655f}em{font-style:normal;font-size:14px;letter-spacing:0;background:#e7f4d5;vertical-align:3px;padding:6px 9px;margin-right:12px;border-radius:8px}
.flow{overflow-x:auto}table{border-collapse:collapse;width:100%;font-size:15px;font-variant-numeric:tabular-nums}
td,th{padding:10px 12px;text-align:left;border-bottom:1px solid #dce2d9}th{background:#edf1e8;color:#284a42;font-size:13px}
pre,code{font-size:13px;overflow-wrap:anywhere;white-space:pre-wrap}pre{background:#eff2eb;padding:15px;border-radius:10px}
aside{background:#ffdeb2;color:#5c3504;padding:16px;border-radius:12px}
@media(max-width:580px){main{padding:12px}header,section{padding:18px}.grid{grid-template-columns:1fr 1fr}article{padding:10px}article small{font-size:10px}td,th{padding:7px}}
@media print{body{font:10pt/1.35 Arial;background:white}main{padding:0}section,article,header{padding:12px}header{color:#103c36;background:white}header p,header small{color:inherit}.grid{grid-template-columns:repeat(2,1fr)}td,th{font-size:9pt}tr,h2,article{break-inside:avoid}h2{break-after:avoid}.flow{overflow:visible}}
`;
const html='<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'+
  '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'">'+
  '<title>Daylist · Local engineering review</title><style>'+css+'</style><main>'+
  '<header><small>Daylist &nbsp; / &nbsp; Engineering review &nbsp; / &nbsp; '+esc(main.generated.slice(0,10))+' UTC</small>'+
  '<h1>Can the dispatcher trust this answer?</h1><p>Local simulation only. Fictional customers, delivery schedules and staff messages. No live pilot days.</p></header>'+
  '<div class="grid">'+badges.map(([k,v,n])=>'<article><small>'+esc(k)+'</small><b>'+esc(v)+'</b><span>'+esc(n)+'</span></article>').join('')+'</div>'+
  (issues.length?'<aside>'+esc(issues.join(' · '))+'</aside>':'')+sections.join('')+'</main></html>';
const folder=join('.pilot','reviews');
mkdirSync(folder,{recursive:true});
const dest=mkdtempSync(join(folder,'daylist-'));
const hashes={};
function save(name,body){
  const output=typeof body==='string'?body:JSON.stringify(body,null,2)+'\n';
  writeFileSync(join(dest,name),output,{flag:'wx'});
  hashes[name]=createHash('sha256').update(output).digest('hex');
}
save('index.html',html);
save('README.txt',[
  'DAYLIST | LOCAL EVALUATION | SYNTHETIC FIXTURES ONLY',
  'Open index.html. No server, network, private records or spreadsheet software required.',
  'The model is '+model.model+'. The first-attempt score is for the challenge subset of language-first-attempt.json.',
  'language-before.json contains discovery only. language-after.json is the retest, not another unseen challenge.',
  'accuracy-before.json and accuracy-after.json compare one fixed local benchmark; stress.json has an additional generated seed.',
  'calendars.json includes '+calendars.length+' simulations; the first contains the one shared automated and model suite. Do not multiply those counts.',
  'review.json contains summary tables. SHA256SUMS.txt covers the other files, not the enclosing archive.',
  'All language probes were authored for this project. Prompt selection and grading are not independently blinded.',
  'First run IDs: '+[baseId,probeId,challengeId].join(', ')+'. Final IDs: '+[replayId,scaleId,finalId].join(', ')+'.',
  'The benchmark had an initial formatting false positive (decimal padding). The same corrected scorer is used on BOTH comparison runs.',
  'An early full run stopped on a balance-text compatibility assertion. The reply was fixed, retaining the test. A probe typing error was also corrected.',
  'Run the checks with the corresponding local source and locked dependencies. More details: docs/DAYLIST-BENCHMARK.md.',
  'No deployment, customer consent, payment, demand, business results or company activity can be inferred from this package.'
].join('\n')+'\n');
save('accuracy-before.json',before);
save('accuracy-after.json',after);
save('stress.json',stress);
save('language-before.json',original);
save('language-first-attempt.json',firstAttempt);
save('language-after.json',probe);
save('calendars.json',calendars);
save('review.json',{synthetic:true,realPilotDays:0,issues,mainId:finalId,badges,totals,profileRows,langRows,checksRatio,
  missed:mistakes.length,challengeMisses:gap,unsafe:probe.unsafe,errors:probe.errors,sourceHashes:stress.sourceHashes});
save('SHA256SUMS.txt',Object.entries(hashes).map(([f,s])=>s+'  '+f+'\n').join(''));
console.log(dest);
console.table(langRows);
console.table(profileRows);
console.log({issues,checksRatio,challengeScore:pct(challenge.length-gap,challenge.length)});
if(issues.length || probe.unsafe || probe.errors || stress.failed || after.failed)process.exitCode=1;
