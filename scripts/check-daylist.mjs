import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {readFile} from 'node:fs/promises';
import {createInterface} from 'node:readline';
import {resolve} from 'node:path';
import {tmpdir} from 'node:os';

const path=resolve('release/Daylist');
const html=await readFile(resolve(path,'Daylist.html'),'utf8');
const scripts=[...html.matchAll(/<script>([\s\S]*?)<\/script>/g)];
assert.equal(scripts.length,1);
const hash=createHash('sha256').update(scripts[0][1]).digest('base64');
assert.ok(html.includes("script-src 'sha256-"+hash+"'"));
assert.ok(html.includes("connect-src 'none'"));
assert.ok(html.includes('data-local="off"'));
assert.doesNotMatch(html,/<(?:img|script|link|iframe)\b[^>]*(?:src|href)=|https?:\/\/|localStorage|indexedDB|sendBeacon|WebSocket/i);
const child=spawn(process.execPath,[resolve(path,'daylist.cjs'),'--tools-only'],{
  cwd:tmpdir(),stdio:['ignore','pipe','inherit'],windowsHide:true
});
const timeout=setTimeout(()=>child.kill(),12000);
try{
  const lines=createInterface({input:child.stdout});
  const url=await new Promise((ok,fail)=>{
    lines.on('line',line=>{
      const match=line.match(/http:\/\/127\.0\.0\.1:\d+$/);
      if(match)ok(match[0]);
    });
    child.once('error',fail);
    child.once('exit',()=>fail(Error('Could not start local demo.')));
  });
  const page=await fetch(url);
  assert.equal(page.status,200);
  assert.ok((await page.text()).includes("connect-src 'self'"));
  assert.equal((await fetch(url+'/status').then(r=>r.json())).model,null);
  for(const route of ['/plan','/triage']){
    const post=origin=>fetch(url+route,{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:'{}'});
    assert.equal((await post('https://unrelated.invalid')).status,403);
    assert.equal((await post(url)).status,503);
  }
  assert.equal((await fetch(url+'/.env')).status,404);
  console.log('Daylist: verified offline script hash, no external assets, loopback-only tools mode, no model dependency and rejected cross-site requests.');
}finally{
  clearTimeout(timeout);
  if(child.exitCode===null&&!child.signalCode){const stopped=once(child,'exit');child.kill();await stopped;}
}
