// Both launchers use one in-memory capability per tab. Never put passwords or
// capabilities in storage, cookies, URLs or exported records.
window.openLocalVault = function openLocalVault(product) {
  let token = '', pending, expiration;
  const panel = document.createElement('dialog');
  panel.setAttribute('aria-labelledby','vaultTitle');
  panel.style.cssText = 'margin:auto;max-width:min(430px,92vw);width:100%;border:1px solid #c5d6cc;border-radius:20px;color:#183b32;background:#fdfdf9;padding:25px;box-shadow:0 18px 80px #102f2850;font:15px/1.5 system-ui;text-align:left';
  panel.innerHTML = '<style>dialog#localVault::backdrop{background:#102f28cf;backdrop-filter:blur(8px)}#localVault label{display:block;font-weight:600;margin:14px 0;color:#284e44}#localVault input{display:block;width:100%;font:16px system-ui;padding:10px;margin-top:6px;border-radius:8px;border:1px solid #9db5a8;background:white;color:#16392c;box-sizing:border-box}#localVault [hidden]{display:none}#localVault button{width:100%;color:white;background:#145846;padding:12px;border-radius:10px;border:none;font-weight:600;cursor:pointer}</style>'+
    '<div style="font-size:12px;letter-spacing:.12em;font-weight:700;color:#35765f" id="vaultProduct"></div>'+
    '<h2 id="vaultTitle" style="margin:8px 0 12px;font-size:24px">Open a private vault</h2>'+
    '<form autocomplete="off"><label>Vault code<input id="vaultCode" value="main" required maxlength="32" pattern="[a-z0-9][a-z0-9_\\-]{0,31}" spellcheck="false"></label>'+
    '<p id="vaultNote" style="margin:0 0 14px"></p>'+
    '<label>Passphrase<input id="vaultPass" type="password" minlength="12" maxlength="256" autocomplete="off" required></label>'+
    '<label id="vaultRepeat">Repeat passphrase<input id="vaultConfirm" type="password" maxlength="256" autocomplete="new-password"></label>'+
    '<p role="alert" style="color:#912d22" id="vaultError"></p><button type="submit">Continue</button></form>'+
    '<p style="margin:14px 0 0;font-size:13px">Only this device. Use a different code and passphrase for each owner. Keep a private backup. Exports and original files stay readable.</p>';
  panel.id='localVault';
  document.body.append(panel);
  const el=id=>panel.querySelector('#'+id);
  const code=el('vaultCode'),password=el('vaultPass'),confirm=el('vaultConfirm');
  const button=panel.querySelector('button');
  el('vaultProduct').textContent=product.toUpperCase()+'  /  LOCAL STORAGE';
  panel.oncancel=event=>event.preventDefault();
  const lock=document.createElement('button');
  lock.type='button';
  lock.hidden=true;
  lock.textContent='Lock vault';
  lock.style.cssText='font:600 13px system-ui;border:1px solid #91ac9e;color:#184e42;background:#f3f9f3;border-radius:18px;padding:7px 15px;margin:6px;cursor:pointer';
  (document.querySelector('nav .tools')||document.querySelector('header')||document.body).append(lock);
  async function send(body) {
    const response=await fetch('/vault',{method:'POST',headers:{'Content-Type':'application/json','X-Studio':'local','X-BMF-Session':token},
      body:JSON.stringify(body),cache:'no-store',redirect:'error'});
    const value=await response.json();
    if (!response.ok) throw Error(value.error || 'Cannot open this vault.');
    return value;
  }
  let mode, seq=0;
  async function check(){
    const current=++seq;
    mode=null;
    button.disabled=true;
    password.value=confirm.value='';
    el('vaultError').textContent='';
    if (!code.validity.valid) {
      el('vaultNote').textContent='Use lowercase letters, digits, _ or - and begin with a letter or digit.';
      return;
    }
    try {
      const state=await send({mode:'status',slot:code.value});
      if(current!==seq)return;
      mode=state.exists?'open':state.legacy?'migrate':'create';
      const fresh=mode!=='open';
      el('vaultTitle').textContent=fresh?'Protect your workspace':'Unlock your workspace';
      el('vaultNote').textContent=(mode==='migrate'?'Close the old app first. The original database stays unencrypted. A verified encrypted copy will be created. ':
        mode==='create'?'This code creates an empty vault. Check the code if you expected existing records. ':
        'Opening this vault locks the previous session on this launcher. '+(state.legacy?'The older unencrypted file is still present. ':'') )+
        (fresh?'Use at least 12 characters. There is no password reset.':'');
      el('vaultRepeat').hidden=!fresh;
      confirm.required=fresh;
      button.textContent=mode==='open'?'Unlock vault':mode==='migrate'?'Create encrypted copy':'Create encrypted vault';
      button.disabled=false;
    } catch(err){if (current===seq) el('vaultError').textContent=err.message;}
  }
  code.oninput=check;
  function relock() {
    if (!token) return;
    const done=send({mode:'lock'}).catch(()=>{});
    token='';
    window.dispatchEvent(new Event('bmf-lock'));
    document.body.replaceChildren();
    void done.finally(()=>location.reload());
    setTimeout(()=>location.reload(),1000);
  }
  lock.onclick=()=>{
    const confirmLock=document.createElement('dialog');
    confirmLock.style.cssText=panel.style.cssText;
    confirmLock.setAttribute('aria-labelledby','lockQuestion');
    confirmLock.innerHTML='<h2 id="lockQuestion">Lock this vault?</h2>'+
      '<p>Saved work stays encrypted on this computer. Unsaved edits will be discarded.</p>'+
      '<div style="display:flex;justify-content:flex-end;gap:10px"><button type="button" autofocus>Keep working</button>'+
      '<button type="button" class="primary" style="color:white;background:#145846">Lock and clear</button></div>';
    const [stay,leave]=confirmLock.querySelectorAll('button');
    stay.onclick=()=>confirmLock.close();
    leave.onclick=relock;
    confirmLock.onclose=()=>confirmLock.remove();
    document.body.append(confirmLock);
    confirmLock.showModal();
  };
  let lastActivity=Date.now(),lastPing=Date.now();
  function touch(){
    lastActivity=Date.now();
    clearTimeout(expiration);
    expiration=setTimeout(relock,30*60*1000);
  }
  for(const name of ['keydown','pointerdown','input','wheel']) {
    document.addEventListener(name,()=>{ if(token)touch(); },{passive:true});
  }
  setInterval(async()=>{
    if (!token||document.hidden) return;
    if(Date.now()-lastActivity>=30*60*1000){relock();return;}
    try {
      const active=lastActivity>lastPing;
      await send({mode:active?'touch':'check'});
      if (active)lastPing=Date.now();
    } catch {relock();}
  },30000);
  window.addEventListener('pagehide',()=>{
    if(token)fetch('/vault',{method:'POST',keepalive:true,redirect:'error',headers:{'Content-Type':'application/json','X-Studio':'local','X-BMF-Session':token},body:'{"mode":"lock"}'}).catch(()=>{});
    token='';
  });
  window.addEventListener('pageshow',event=>{if(event.persisted)location.reload();});
  document.addEventListener('visibilitychange',async()=>{
    if (!document.hidden && token) {
      if (Date.now()-lastActivity>=30*60*1000) {relock();return;}
      try {await send({mode:'check'});} catch {relock();}
    }
  });
  async function unlock(){
    if(token) {touch();return token;}
    if(!pending) pending=new Promise(resolve=>{
      panel.querySelector('form').onsubmit=async event=>{
        event.preventDefault();
        if(!mode||button.disabled)return;
        code.disabled=button.disabled=true;
        try{
          const data=await send({mode,slot:code.value,passphrase:password.value,confirm:confirm.value});
          if(!data.token) throw Error('Vault is locked.');
          token=data.token;
          panel.close();
          lock.hidden=false;
          touch();
          resolve(token);
        }catch(err){el('vaultError').textContent=err.message;password.focus();}
        finally{password.value=confirm.value='';code.disabled=button.disabled=false;}
      };
      panel.showModal();
      check().then(()=>password.focus());
    });
    return pending;
  }
  return {unlock,expired:()=>{if(token)relock();}};
};
