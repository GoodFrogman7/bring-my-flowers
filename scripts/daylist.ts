/** Portable launcher. No .env, legacy business database or WhatsApp client. */
import {createServer} from 'node:http';
import {once} from 'node:events';
import {spawn, spawnSync, ChildProcess} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {homedir} from 'node:os';
import {supportsWorkspaces,workspaceStore} from './daylistStore';
import {AddressInfo} from 'node:net';
import {mappingSchema,mappingPrompt,numbered,readLabels,roles} from '../src/business/studioImport';
import {LocalOllama} from '../src/llm/localOllama';
import {askPrompt,askSchema,parseAsk,classifyAsk} from '../src/business/planner';
import {intentPrompt, intentSchema, parsePlan, triagePrompt, triageSchema, validatedHint} from '../src/business/dayAgent';

const host='127.0.0.1';
let child: ChildProcess | undefined;
let model: LocalOllama | undefined;
let busy = false;

function endDaemon() {
  if (!child?.pid || child.exitCode!==null || child.signalCode!==null || child.killed) return;
  // Kill only this launcher's child tree; terminating the server alone on
  // Windows can orphan gigabytes of runner memory.
  if (process.platform==='win32' && process.env.SystemRoot) {
    const taskkill=join(process.env.SystemRoot,'System32','taskkill.exe');
    if(spawnSync(taskkill,['/PID',String(child.pid),'/T','/F'],
      {stdio:'ignore',windowsHide:true,timeout:5000}).status===0) return;
  }
  child.kill();
}

// Bind an isolated daemon to loopback. Never reuse an existing Ollama service
// with unknown cloud settings. Do not install, pull or update any models.
async function startModel() {
  const probe = createServer();
  probe.listen(0,host);
  await once(probe,'listening');
  const endpoint = host+':'+(probe.address() as AddressInfo).port;
  await new Promise<void>(resolve => probe.close(()=>resolve()));
  const daemon = spawn('ollama',['serve'],{
    windowsHide:true,stdio:'ignore',
    env:{...process.env, OLLAMA_HOST:endpoint, OLLAMA_NO_CLOUD:'1',
      OLLAMA_NUM_PARALLEL:'1', OLLAMA_MAX_LOADED_MODELS:'1', OLLAMA_KEEP_ALIVE:'2m'}
  });
  child=daemon;
  let stopped=false;
  const unavailable=()=>{ stopped=true; model=undefined; };
  daemon.on('error',unavailable);
  daemon.on('exit',unavailable);
  for(let i=0;i<30&&!stopped;i++) {
    await new Promise(resolve=>setTimeout(resolve,250));
    try {
      const origin='http://'+endpoint;
      const response = await fetch(origin+'/api/tags',{redirect:'error',signal:AbortSignal.timeout(1000)});
      const {models} = await response.json() as {models:Array<{name:string}>};
      const modelName=['llama3.2:3b','bmf-owner:v1','llama3.2:1b','qwen3:4b','qwen3:1.7b','llama3.1:8b'].find(name=>models.some(m=>m.name===name));
      if(modelName && !stopped) model = new LocalOllama(origin,modelName,60000);
      if(!model) daemon.kill();
      return;
    } catch { /* keep built-in tools usable during local startup */ }
  }
  if(!stopped) daemon.kill();
}

async function main() {
  const testDir=(process.argv.includes('--tools-only')||process.argv.includes('--test-local-model'))&&process.env.DAYLIST_TEST_DIR;
  if(process.argv.includes('--test-local-model')&&!testDir)throw Error('A separate test directory is required.');
  const {workspace,vault}=workspaceStore(testDir || join(homedir(),'.daylist'));
  const html=readFileSync(join(__dirname,'Daylist.html'),'utf8')
    .replace('data-storage="off"',supportsWorkspaces ? 'data-storage="on"' : 'data-storage="off"')
    .replace("connect-src 'none'","connect-src 'self'").replace('data-local="off"','data-local="on"');
  const server=createServer(async(req,res)=>{
    const origin='http://'+host+':'+(server.address() as AddressInfo).port;
    const end=(code:number,data:object={})=>{
      res.writeHead(code,{'Content-Type':'application/json'});
      res.end(JSON.stringify(data));
    };
    res.setHeader('Cache-Control','no-store');
    res.setHeader('X-Frame-Options','DENY');
    res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('Cross-Origin-Resource-Policy','same-origin');
    if(req.headers.host!==origin.slice(7) || (req.headers.origin && req.headers.origin!==origin)) return end(403);
    if(req.method==='GET' && req.url==='/'){
      res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'});res.end(html);return;
    }
    if(req.method==='GET' && req.url==='/status') return end(200,{model:model?.model??null});
    if(req.method!=='POST' || !['/plan','/triage','/workspace','/suggest','/vault','/interpret'].includes(req.url??'')) return end(404);
    if(req.headers.origin!==origin || req.headers['content-type']!=='application/json') return end(403);
    if(req.url==='/workspace'||req.url==='/vault') {
      if(!supportsWorkspaces) return end(503);
      try {
        let raw='';
        req.setEncoding('utf8');
        for await (const chunk of req) {
          raw+=chunk;
          if (raw.length>(req.url==='/vault'?4096:4000000)) return end(413);
        }
        const token=req.headers['x-bmf-session'];
        const reply=req.url==='/vault'?vault.command(JSON.parse(raw),token):workspace(JSON.parse(raw),token);
        return end(reply.status,reply.data);
      }catch { return end(400); }
    }
    if(req.url==='/interpret'&&!vault.access(req.headers['x-bmf-session']))return end(401);
    if(!model || busy) return end(503);
    const local=model;
    try {
      let raw='';
      req.setEncoding('utf8');
      for await(const chunk of req) {
        raw+=chunk;
        if(raw.length>4000) return end(413);
      }
      const payload=JSON.parse(raw);
      if(req.url==='/suggest'){
        const {headers,role}=payload;
        if(!roles.includes(role)||!Array.isArray(headers)||!headers.length||headers.length>100||
           headers.some(h=>typeof h!=='string'||h.length>100))return end(400);
        if(busy || local!==model)return end(503);
        busy=true;
        try{
          const result=await local.plan(mappingPrompt,JSON.stringify({role,headers:numbered(headers)}),mappingSchema(role,headers.length));
          return end(200,{mapping:readLabels(result,role,headers)});
        }finally{busy=false;}
      }
      const {question}=payload;
      if(req.url==='/interpret'){
        if(typeof question!=='string'||!question.trim()||question.length>300||Object.keys(payload).length!==1)return end(400);
        if(busy||local!==model)return end(503);
        busy=true;
        try {
          // The model may propose an intent. It never supplies facts, amounts, IDs or commands.
          const hint=parseAsk(await local.plan(askPrompt,question,askSchema,true));
          return hint ? end(200,{...hint,when:classifyAsk(question).when}) : end(422);
        } finally {busy=false;}
      }
      const triage=req.url==='/triage';
      if(typeof question!=='string'||!question.trim()||question.length>(triage?1100:500)) return end(400);
      if(busy || local!==model) return end(503);
      busy=true;
      try {
        if(triage) {
          const suggestion=await local.plan(triagePrompt,question,triageSchema);
          return end(200,{hint:validatedHint(question,suggestion)});
        }
        const plan=await local.plan(intentPrompt,question,intentSchema);
        return end(200,{tool:parsePlan(plan)});
      } finally { busy=false; }
    } catch { return end(503); }
  });
  process.once('exit',()=>{vault.close();endDaemon();});
  for(const event of ['SIGINT','SIGTERM','SIGHUP'] as const) process.once(event,()=>{server.close();process.exit(0);});
  server.listen(0,host);
  await once(server,'listening');
  const url='http://'+host+':'+(server.address() as AddressInfo).port;
  console.log('LocalDaybook · only on this computer: '+url+'\nKeep this window open. Press Ctrl+C to close.');
  if(process.argv.includes('--open') && process.platform==='win32') {
    spawn('explorer.exe',[url],{windowsHide:true,stdio:'ignore'}).on('error',()=>console.log('Open the address above in your browser.'));
  }
  if(!process.argv.includes('--tools-only')) await startModel();
  console.log(model?'Local planner: '+model.model:'Local tools only. No downloaded model selected.');
}
main().catch(()=>{console.error('Could not open Daylist. Keep Daylist.html beside this launcher.');process.exit(1);});
