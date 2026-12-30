import {zipSync} from 'fflate';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { rolldown } from 'rolldown';

for (const [entry,templateFile,placeholder,outputFile] of [
  ['app.js','index.html','PILOT_JS','Daylist.html'],
  ['compare.js','compare.html','REVIEW_JS','Compare-deliveries.html']
]) {
  const bundle = await rolldown({input:'pilot/'+entry, platform:'browser'});
  try {
    const {output} = await bundle.generate({format:'iife'});
    const [chunk] = output;
    if (output.length !== 1 || chunk.type !== 'chunk' || chunk.imports.length ||
        chunk.dynamicImports.length) {
      throw Error('Offline page must contain one self-contained script.');
    }
    let template = await readFile('pilot/'+templateFile,'utf8');
    if(entry==='app.js'){
      const css=await readFile('pilot/planner.css','utf8');
      const names='arrow-left arrow-right arrow-up arrow-down calendar-days calendar-clock check chevron-right circle-alert circle-check clipboard-list file-up flower-2 folder-open list-checks message-circle pencil printer shield-check undo-2 x'.split(' ');
      const icons=await Promise.all(names.map(async name=>{
        const source=await readFile('node_modules/lucide-static/icons/'+name+'.svg','utf8');
        const svg=source.slice(source.indexOf('<svg')).replace(/xmlns="[^"]+"/,'aria-hidden="true" focusable="false"');
        return '<template id="i-'+name+'">'+svg+'</template>';
      }));
      template=template.replace('/* PLANNER_STYLE */',()=>css).replace('<!-- PLANNER_ICONS -->',()=>icons.join(''));
    }
    const script = chunk.code.replace(/\r\n/g, '\n').replace(/<\/script/gi,'<\\/script');
    const hash = createHash('sha256').update(script).digest('base64');
    const html = template.replace('SCRIPT_HASH',hash).replace('/* '+placeholder+' */',()=>script);
    await mkdir('release/Daylist',{recursive:true});
    await writeFile('release/Daylist/'+outputFile,html);
  } finally {
    await bundle.close();
  }
}
const server = await rolldown({input:'scripts/daylist.ts', platform:'node',external:['encoding']});
try {
  await server.write({format:'cjs',file:'release/Daylist/daylist.cjs'});
} finally { await server.close(); }
const licenses = ['node-fetch/LICENSE.md','whatwg-url/LICENSE.txt','webidl-conversions/LICENSE.md','fflate/LICENSE','xlsx/LICENSE','lucide-static/LICENSE'];
const notices = await Promise.all(licenses.map(async name => name+'\n'+await readFile('node_modules/'+name,'utf8')));
notices.push('tr46 0.0.3 · MIT · Sebastian Mayr\n'+notices[1].slice(notices[1].indexOf('Permission is hereby granted')));
await writeFile('release/Daylist/NOTICE.txt', notices.join('\n\n'));
const windowsLauncher=await readFile('pilot/open.cmd','utf8');
await writeFile('release/Daylist/Open Daylist.cmd',windowsLauncher);
await writeFile('release/Daylist/Open private workspace.cmd',
  windowsLauncher.replace(' --open',' --tools-only --open').replace('local assistant','encrypted workspace'));
await writeFile('release/Daylist/Start here.txt', await readFile('pilot/Start here.txt'));
// Explicit allowlist keeps the owner's drafts, logs, reports and databases out.
const reviewKit = {'Start here.txt':await readFile('pilot/Offline review.txt')};
for (const name of ['Daylist.html','Compare-deliveries.html','NOTICE.txt']) {
  reviewKit[name]=await readFile('release/Daylist/'+name);
}
await writeFile('release/Offline-pilot.zip',zipSync(reviewKit));
// Build the public example only on request. Never package an entire work directory.
if (process.argv.includes('--review-example')) {
  const example = {
    'Compare-deliveries.html':reviewKit['Compare-deliveries.html'],
    'NOTICE.txt':reviewKit['NOTICE.txt'],
    'LICENSE.txt':await readFile('LICENSE')
  };
  await mkdir('examples',{recursive:true});
  const opts={level:9,mtime:new Date(2020,0,1)};
  await writeFile('examples/LocalDaybook-review.zip',zipSync(example,opts));
  await writeFile('examples/LocalDaybook-workspace.zip',zipSync({
    'Daylist.html':reviewKit['Daylist.html'],
    'NOTICE.txt':example['NOTICE.txt'],
    'LICENSE.txt':example['LICENSE.txt'],
    'Start here.txt':await readFile('pilot/Workspace preview.txt')
  },opts));
}
const savedKit={};
for(const name of ['Daylist.html','Compare-deliveries.html','daylist.cjs','Open Daylist.cmd','Open private workspace.cmd','Start here.txt','NOTICE.txt']){
  savedKit[name]=await readFile('release/Daylist/'+name);
}
await writeFile('release/Daylist-vault.zip',zipSync(savedKit));
console.log('Ready: release/Daylist-vault.zip (encrypted workspaces) or Offline-pilot.zip (in memory).');
