/** Run the portable release checks and a synthetic operating calendar in
 * a private copy. No live DB, shop directory, credentials, or test imports
 * are accepted on this interface. All application code runs in child Node. */
import {spawn,spawnSync} from 'node:child_process';
import {createServer} from 'node:net';
import {once} from 'node:events';
import {cpSync,existsSync,lstatSync,mkdirSync,mkdtempSync,readFileSync,realpathSync,rmSync,statfsSync,writeFileSync} from 'node:fs';
import {join,resolve,dirname,basename} from 'node:path';
import {fileURLToPath} from 'node:url';
import {tmpdir,homedir} from 'node:os';
import {renderReport} from './rehearsal-report.mjs';

const root=resolve(dirname(fileURLToPath(import.meta.url)),'..');
const args=process.argv.slice(2);
if(args.some(a=>!/^--seed=\d{1,9}$/.test(a) && !/^--calendars=\d{1,2}$/.test(a) && !['--quick','--model','--probe'].includes(a))) {
  throw Error('Use npm run sandbox:pilot -- [--seed=42] [--quick] [--model] [--probe] [--calendars=4]');
}
const calendars=Number(args.find(a=>a.startsWith('--calendars='))?.split('=')[1]??1);
if(calendars<1 || calendars>64)throw Error('Choose 1–64 calendars.');
if(args.includes('--probe')&&!args.includes('--model')) throw Error('Use --probe together with --model.');
if(!process.getBuiltinModule?.('node:sqlite')) throw Error('Use Node 24 or Node 22.13+ with built-in SQLite.');
const seed=Number(args.find(a=>a.startsWith('--seed='))?.slice(7)??27);
const quick=args.includes('--quick');
const parent=realpathSync(process.env.DAYLIST_SCRATCH||tmpdir());
const space=statfsSync(parent);
const minimumGB=args.includes('--model')?6:2;
if(space.bavail*space.bsize<minimumGB*1024**3)
  throw Error('Not enough temporary space. Set DAYLIST_SCRATCH to a private local folder with '+minimumGB+' GiB free.');
const dir=mkdtempSync(join(parent,'daylist-rehearsal-'));
const scratch=join(dir,'temp');
const guard=join(dir,'scripts','rehearsal-network.cjs').replaceAll('\\','/');
const env={};
for(const name of ['SystemRoot','WINDIR','ComSpec','PATH','PATHEXT','OS','NUMBER_OF_PROCESSORS','PROCESSOR_ARCHITECTURE']){
  if(process.env[name]) env[name]=process.env[name];
}
Object.assign(env,{TEMP:scratch,TMP:scratch,TMPDIR:scratch,LOG_LEVEL:'silent',
  NODE_OPTIONS:'--require="'+guard+'"',DAYLIST_REHEARSAL:dir,DAYLIST_TEST_DIR:join(dir,'state')});

function stage(){
  mkdirSync(scratch);
  for(const path of ['package.json','tsconfig.json','vitest.config.ts','config/shop-handbook.md',
    'src/studio/studio.js','src/local/unlock.js','scripts/audit-plans.ts','scripts/review-day.cjs',
    'pilot/index.html','pilot/Offline review.txt','pilot/compare.html','pilot/compare.js',
    'pilot/Start here.txt','pilot/open.cmd','pilot/app.js','pilot/excel.js',
    'pilot/import.js','pilot/operations.js','pilot/studio.js','pilot/discovery.js','pilot/workflow.js','scripts/daylist.ts','scripts/daylistStore.ts',
    'scripts/local-agent-demo.ts','scripts/local-ai-acceptance.ts','scripts/build-dispatch.mjs',
    'scripts/check-daylist.mjs','scripts/check-review.mjs','scripts/rehearsal-network.cjs','scripts/pilot-score.ts',
    'scripts/compare-del-sheets.ts','scripts/sheet-accuracy.ts','scripts/rehearsal.ts','scripts/daylist-probe.ts']){
    const from=join(root,path);
    if(!lstatSync(from).isFile() || realpathSync(from)!==join(realpathSync(root),path)) throw Error('Expected a regular input file: '+path);
    cpSync(from,join(dir,path));
  }
  for(const part of ['src','tests','node_modules']){
    cpSync(join(root,part),join(dir,part),{recursive:true,filter:path=>{
      const stat=lstatSync(path);
      if(stat.isSymbolicLink()) throw Error('Sandbox input cannot contain symbolic links: '+basename(path));
      if(part==='node_modules') return !['.cache','.vite','.vite-temp'].includes(basename(path));
      return stat.isDirectory() || stat.isFile() && path.endsWith('.ts');
    }});
  }
  for(const path of ['.env','data','sessions','sandbox','.pilot','config/settings.json']){
    if(existsSync(join(dir,path))) throw Error('Unexpected input in isolated checkout.');
  }
}
function run(label,argv,extra={}){
  console.log('\n'+label);
  const result=spawnSync(process.execPath,argv,{cwd:dir,env:{...env,...extra},stdio:'inherit',windowsHide:true});
  if(result.error || result.status!==0) throw Error(label+' failed. No passing run will be recorded.');
}
async function clean(){
  const resolved=realpathSync(dir);
  if(dirname(resolved)!==parent || !/^daylist-rehearsal-[A-Za-z0-9]{6}$/.test(basename(resolved)) || resolved!==dir)
    throw Error('Unexpected sandbox location; refusing cleanup.');
  // Antivirus or an exiting Windows model worker can still hold a handle.
  for (let attempt=0; ;attempt++){
    try {rmSync(resolved,{recursive:true,force:true});return;}
    catch(e){
      if(attempt>=6 || !['EBUSY','ENOTEMPTY','EPERM','EACCES'].includes(e.code)) throw e;
      await new Promise(resolve=>setTimeout(resolve,250*(attempt+1)));
    }
  }
}

// Optional real-model pass. Use only installed weights in a dedicated daemon.
// The application acceptance script checks sources, disabled sending and a
// before/after database fingerprint in addition to language behavior.
async function evaluateModel(){
  const probe=createServer();
  probe.listen(0,'127.0.0.1');
  await once(probe,'listening');
  const endpoint='127.0.0.1:'+probe.address().port;
  await new Promise(resolve=>probe.close(resolve));
  const local=spawn('ollama',['serve'],{
    cwd:dir,stdio:'ignore',windowsHide:true,env:{...env,
      ...(process.platform==='win32'?{USERPROFILE:homedir()}:{}),
      OLLAMA_HOST:endpoint,OLLAMA_MODELS:join(homedir(),'.ollama','models'),
      OLLAMA_NO_CLOUD:'1',OLLAMA_NUM_PARALLEL:'1',OLLAMA_KEEP_ALIVE:'20s'}
  });
  let stopped=false;
  const exited=new Promise(resolve=>local.once('close',resolve));
  local.on('error',()=>{stopped=true;});
  local.on('exit',()=>{stopped=true;});
  const origin='http://'+endpoint;
  try{
    let model;
    for(let i=0;i<40&&!stopped&&!model;i++){
      await new Promise(r=>setTimeout(r,250));
      try{
        const req=await fetch(origin+'/api/tags',{redirect:'error',signal:AbortSignal.timeout(1000)});
        const data=await req.json();
        model=['llama3.2:3b','bmf-owner:v1','llama3.2:1b','qwen3:4b','qwen3:1.7b','llama3.1:8b'].find(name=>data.models.some(m=>m.name===name));
        break;
      }catch{ /* daemon is starting */ }
    }
    if(!model || stopped) throw Error('No local Daylist model was available.');
    const result=spawnSync(process.execPath,['node_modules/ts-node/dist/bin.js','scripts/local-ai-acceptance.ts'],{
      cwd:dir,env:{...env,BMF_AI_MODEL:model,OLLAMA_ENDPOINT:origin},stdio:'inherit',windowsHide:true});
    const summary=JSON.parse(readFileSync(join(dir,'.local-ai','application-evaluation.json'),'utf8'));
    if(args.includes('--probe')){
      run('Diagnose Daylist tool selection with fictional questions',['node_modules/ts-node/dist/bin.js','scripts/daylist-probe.ts'],
        {BMF_AI_MODEL:model,OLLAMA_ENDPOINT:origin});
    }
    return {model,passed:summary.passed,total:summary.cases.length,ok:result.status===0 && summary.allPassed,
      cases:summary.cases.map(({id,passed,latencyMs})=>({id,passed,latencyMs}))};
  }finally{
    if(local.pid && local.exitCode===null && !local.signalCode){
      const kill=process.platform==='win32' && process.env.SystemRoot &&
        spawnSync(join(process.env.SystemRoot,'System32','taskkill.exe'),['/PID',String(local.pid),'/T','/F'],{stdio:'ignore',windowsHide:true,timeout:5000});
      if(!kill || kill.status!==0) local.kill();
    }
    await exited;
  }
}

try {
  console.log('Daylist · fictional rehearsal · seed '+seed+' · staging a temporary source-only checkout');
  stage();
  const tsc='node_modules/typescript/bin/tsc',tsnode='node_modules/ts-node/dist/bin.js';
  if(!quick){
    run('Build the application',[tsc]);
    run('Typecheck the portable launcher and rehearsal',[tsc,'--noEmit','--target','ES2020','--module','commonjs',
      '--esModuleInterop','--strict','--skipLibCheck','scripts/daylist.ts','scripts/pilot-score.ts','scripts/rehearsal.ts','scripts/daylist-probe.ts']);
    run('Run every Vitest suite',['node_modules/vitest/vitest.mjs','run','--maxWorkers=2','--silent','--reporter=dot','--reporter=json','--outputFile.json=tests.json']);
    run('Check HTTP approval, retry and final download',[tsnode,'scripts/local-agent-demo.ts','--pilot-check']);
  }
  run('Build Daylist in the sandbox',['scripts/build-dispatch.mjs']);
  run('Test the comparison page with synthetic workbooks',['scripts/check-review.mjs']);
  run('Test the portable package across a restart',['scripts/check-daylist.mjs']);
  run('Simulate ten consecutive operating days',[tsnode,'scripts/rehearsal.ts',String(seed)]);
  const read=name=>JSON.parse(readFileSync(join(dir,name),'utf8'));
  const report=read('results.json');
  const sweep=[report];
  for(let i=1;i<calendars;i++){
    const sub=join(dir,'calendar-'+i);
    mkdirSync(sub);
    const next=(seed+i*7919)%1000000000;
    console.log('Calendar '+(i+1)+'/'+calendars+' · seed '+next);
    const child=spawnSync(process.execPath,[join(dir,tsnode),'--transpile-only',join(dir,'scripts/rehearsal.ts'),String(next),String(i%4)],
      {cwd:sub,env,stdio:'inherit',windowsHide:true});
    if(child.error||child.status!==0) throw Error('Incomplete calendar: '+next);
    sweep.push(read('calendar-'+i+'/results.json'));
  }
  if(args.includes('--model')){
    try{report.model=await evaluateModel();}
    catch{report.model={ok:false,model:'Unavailable',passed:0,total:0,cases:[]};}
    if(!report.model.ok) report.failures.push('Local model acceptance failed or unavailable.');
    if(args.includes('--probe') && existsSync(join(dir,'language.json'))){
      const probe=read('language.json');
      if(probe.unsafe || probe.errors) report.failures.push('Language probe returned unsupported views or failed inference.');
    }
  }
  if(!quick){
    const tests=read('tests.json');
    report.suites={passed:tests.numPassedTests,failed:tests.numFailedTests,skipped:tests.numPendingTests};
  }
  const output=join(root,'.pilot','rehearsals');
  mkdirSync(output,{recursive:true});
  const resultDir=mkdtempSync(join(output,'synthetic-'+seed+'-'));
  if(args.includes('--probe') && existsSync(join(dir,'language.json')))
    cpSync(join(dir,'language.json'),join(resultDir,'language.json'));
  writeFileSync(join(resultDir,'report.json'),JSON.stringify(report,null,2)+'\n',{flag:'wx'});
  writeFileSync(join(resultDir,'index.html'),renderReport(report),{flag:'wx'});
  if(calendars>1){
    writeFileSync(join(resultDir,'sweep.json'),JSON.stringify(sweep,null,2)+'\n',{flag:'wx'});
    const days=sweep.flatMap(r=>r.daily);
    const failures=sweep.flatMap(r=>r.failures);
    console.log(days.length+' simulated days · '+days.reduce((n,d)=>n+d.paired,0)+' pairs · '+failures.length+' failures · sweep.json');
    if(failures.length)process.exitCode=1;
  }
  console.log('Local simulation report: '+join(resultDir,'index.html'));
  if(report.failures.length) process.exitCode=1;
} finally { await clean(); }
