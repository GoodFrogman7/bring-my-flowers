// Opt-in smoke check. Only uses already-installed weights and a new, disposable vault.
import assert from 'node:assert/strict';
import {spawn,spawnSync} from 'node:child_process';
import {tmpdir} from 'node:os';
import {mkdtemp,unlink,rmdir} from 'node:fs/promises';
import {join} from 'node:path';
import {createInterface} from 'node:readline';
import {randomUUID} from 'node:crypto';
const dir=await mkdtemp(join(tmpdir(),'localdaybook-model-'));
const child=spawn(process.execPath,['release/Daylist/daylist.cjs','--test-local-model'],
  {windowsHide:true,stdio:['ignore','pipe','inherit'],env:{...process.env,DAYLIST_TEST_DIR:dir}});
try {
  const origin=await new Promise((resolve,reject)=>{
    let address;
    const timer=setTimeout(()=>reject(Error('Startup timed out')),20000);
    child.once('exit',()=>{clearTimeout(timer);reject(Error('Server stopped'));});
    createInterface({input:child.stdout}).on('line',line=>{
      const match=line.match(/http:\/\/127\.0\.0\.1:\d+/);
      if(match)address=match[0];
      if(/^Local (planner|tools)/.test(line)){
        clearTimeout(timer);
        console.log(line);
        if(!address||!line.startsWith('Local planner:'))reject(Error('No offline model available'));
        else resolve(address);
      }
    });
  });
  const headers={Origin:origin,'Content-Type':'application/json'};
  const post=async(route,body,status=200)=>{
    const res=await fetch(origin+route,{method:'POST',headers,body:JSON.stringify(body),signal:AbortSignal.timeout(67000)});
    assert.equal(res.status,status);
    return status===200?res.json():null;
  };
  const passphrase=randomUUID();
  headers['X-BMF-Session']=(await post('/vault',{mode:'create',passphrase,confirm:passphrase})).token;
  await post('/interpret',{question:'hello',table:[]},400);
  for(const [question,intent] of [['Do I have anything lined up tomorrow?','schedule'],['Which destinations should I visit tomorrow?','where']]){
    const begin=Date.now();
    const reply=await post('/interpret',{question});
    console.log('Local answer in',Date.now()-begin,'ms',reply);
    assert.deepEqual(reply,{intent,when:'tomorrow'});
  }
}finally{
  if(child.pid&&child.exitCode===null){
    if(process.platform==='win32')spawnSync(join(process.env.SystemRoot,'System32','taskkill.exe'),['/PID',String(child.pid),'/T','/F'],{windowsHide:true});
    else child.kill('SIGTERM');
  }
  await unlink(join(dir,'daylist-main.vault')).catch(e=>{if(e.code!=='ENOENT')throw e;});
  await rmdir(dir);
}
