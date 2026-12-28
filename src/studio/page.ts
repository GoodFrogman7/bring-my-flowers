export const page = `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Owner studio · LocalDaybook</title>
<style>
:root{--green:#174d3c;--ink:#183932;--muted:#587069;--rule:#dce3dc;--soft:#eff5ed;--paper:#fffefa;--clay:#a34324}
*{box-sizing:border-box}[hidden]{display:none!important}summary{cursor:pointer;color:var(--green);font-weight:600}body{margin:0;background:#f5f5ef;color:var(--ink);font:15px/1.5 system-ui,sans-serif}
main,header>div{max-width:1180px;padding:0 32px;margin:auto}header{background:var(--paper);border-bottom:1px solid var(--rule)}
header>div,.line,.actions,.brand{display:flex;align-items:center;gap:12px;flex-wrap:wrap}
header>div,.line{justify-content:space-between}header>div{padding-block:17px}
.brand{font:600 23px Georgia,serif;letter-spacing:-.7px}.brand svg{width:35px;fill:var(--green)}
main{padding-block:36px 70px}h1,h2,h3,p{margin:0}h1,h2{font:normal clamp(30px,4vw,45px)/1.12 Georgia,serif;letter-spacing:-1.3px;overflow-wrap:anywhere}h2{font-size:28px;letter-spacing:-.6px}h3{font-size:16px}p,small,.muted{color:var(--muted)}p{margin-top:6px}small{font-size:13px}.eyebrow{font-weight:700;font-size:11px;letter-spacing:1.7px;text-transform:uppercase;color:var(--muted);margin-bottom:8px}
button,input,select,a.btn{font:inherit;color:inherit;border:1px solid #cfdad2;border-radius:9px;padding:10px 14px;background:white;max-width:100%;min-width:0}button,a.btn{cursor:pointer;font-size:14px;font-weight:600;text-decoration:none}
button:hover,a.btn:hover{border-color:var(--green);background:var(--soft)}button.primary{color:white;background:var(--green);border-color:var(--green)}button.primary:hover{background:#0c372a}button:disabled{opacity:.6;cursor:wait}
button.flat{border:0;background:transparent;text-decoration:underline;text-underline-offset:4px}button.danger,.warn{color:var(--clay)}
section,.panel{background:var(--paper);padding:25px;border:1px solid var(--rule);border-radius:17px;min-width:0}section{margin-top:22px}
.intro{max-width:755px;margin:6vh auto 0;padding:clamp(24px,5vw,56px);border-top:5px solid var(--green)}
.intro h1{font-size:clamp(34px,5vw,52px);max-width:560px}.intro p{font-size:17px;margin:16px 0 26px}.intro small{display:block;margin-top:18px}
.actions input{flex:1;min-width:155px}.grid,.metrics,.map{display:grid;gap:18px;margin-top:22px}.grid{grid-template-columns:1.45fr 1fr}.metrics{grid-template-columns:repeat(4,1fr);gap:12px}.metric{padding:18px;text-align:left;border:1px solid var(--rule);background:var(--paper);border-radius:13px}
.metric b{display:block;font:normal clamp(25px,3vw,34px)/1.35 Georgia,serif;overflow-wrap:anywhere;font-variant-numeric:tabular-nums}.metric small{font-weight:500}.metric.active{border-color:var(--green);background:var(--soft)}
.map{grid-template-columns:repeat(3,1fr)}.map select{width:100%;margin-top:6px}label{display:block;font-weight:600;font-size:14px}label select{font-weight:400}
.chips{display:flex;gap:7px;flex-wrap:wrap;margin:15px 0}.chips button,.pill,.check{border-radius:30px;font-size:13px;background:var(--soft);color:var(--green);border:1px solid transparent;padding:6px 12px;font-weight:500;overflow-wrap:anywhere}
.chips button:hover{border-color:var(--green)}.pill.late{background:#fcece4;color:#943e22}.check input{accent-color:var(--green);vertical-align:middle}.check{cursor:pointer}
#answer{white-space:pre-wrap;overflow-wrap:anywhere}.result{border-left:3px solid #80a891;margin-top:18px;padding:0 0 0 15px}.result p{color:var(--ink);margin:0 0 6px}.assist{background:#eef4e9}
ul{margin:12px 0 0;padding-left:20px}li{margin-bottom:8px;font-size:14px}.scroll{overflow-x:auto;margin:15px 0}table{width:100%;border-collapse:collapse;text-align:left;font-size:14px}td,th{padding:12px 10px;border-bottom:1px solid var(--rule);max-width:260px;overflow-wrap:anywhere}th{font-size:12px;color:var(--muted);font-weight:600;white-space:nowrap;background:#f6f7f2}td small{display:block}td .pill{display:inline-block}
footer{margin-top:25px}.space{margin-top:20px}#error:not(:empty){background:#fff0e8;padding:14px 20px;color:#833719;border-radius:9px;margin-bottom:20px}
#switch{max-width:230px}#busy{color:var(--green)}#busy:empty{display:none}.source{overflow-wrap:anywhere}
@media(max-width:780px){.metrics,.map{grid-template-columns:1fr 1fr}.grid{grid-template-columns:1fr}main,header>div{padding-inline:16px}section,.panel{padding:17px}main{padding-top:24px}.intro{margin-top:10px}.metric{padding:12px}.brand{font-size:21px}.line,.actions{gap:9px}.actions{max-width:100%}.map{gap:12px}#switch{max-width:52vw}.metric b{font-size:24px}header>div{padding-block:12px}}
@media(max-width:480px){.map{grid-template-columns:1fr}.intro .actions>*{width:100%}header .pill{font-size:11px;padding:5px 8px}.actions input{width:100%}.metrics{gap:8px}.pill{padding:4px 8px}}
</style></head>
<body><header><div><div class="brand"><svg viewBox="0 0 32 32" fill="none" stroke="currentColor" stroke-width="2.1" aria-hidden="true"><rect x="4" y="5" width="24" height="23" rx="4"/><path d="M10 2v7M22 2v7M5 12h22M10 19l4 4 8-8" fill="none" stroke-linejoin="round" stroke-linecap="round"/></svg>LocalDaybook</div>
<span class="pill">● &nbsp; On this device</span><div id="businesses" class="actions"></div></div></header>
<main><div id="error" role="alert"></div><div id="busy" role="status"></div><div id="desk">Opening your local workspace…</div></main>
<input type="file" accept=".csv,text/csv" id="file" hidden><script src="/unlock.js"></script><script src="/studio.js"></script></body></html>`;
