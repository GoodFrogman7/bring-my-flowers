// Build a portable, store-free local kit. Never package a development directory.
// Pass the matching official Node license explicitly. Packaging makes no downloads.
import {readFile,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {zipSync, strToU8} from 'fflate';
import assert from 'node:assert/strict';

if(process.platform!=='win32'||process.arch!=='x64'||process.version!=='v24.16.0'||!process.argv[2])
  throw Error('Use the official Windows x64 Node v24.16.0 runtime and supply its LICENSE path.');
const checked=async(file,hash)=>{
  const bytes=await readFile(file);
  assert.equal(createHash('sha256').update(bytes).digest('hex'),hash,'Unexpected runtime or license. Verify the release before packaging.');
  return bytes;
};
const files={
  'app/node.exe':await checked(process.execPath,'b3094d0b49f9ad602262a9921551737bb97637c05dd357a06ae98188d7290aa3'),
  'app/Node-LICENSE.txt':await checked(process.argv[2],'4573185d56580da2b890ba34a85a409257640f1c5632eade4300137266194d18'),
  'app/LICENSE.txt':await readFile('LICENSE'),
  'Demo.html':await readFile('release/Daylist/Daylist.html')
};
for(const name of ['daylist.cjs','Daylist.html','NOTICE.txt','Compare-deliveries.html'])
  files['app/'+name]=await readFile('release/Daylist/'+name);
const cmd=(ai)=>strToU8([
  '@echo off','setlocal','title LocalDaybook','cd /d "%~dp0"','set "NODE_OPTIONS="','set "NODE_PATH="',
  'set "DAYLIST_TEST_DIR="','set "OLLAMA_NO_CLOUD=1"',
  'echo LocalDaybook  /  Keep this window open while you work.',
  '"%~dp0app\\node.exe" --no-deprecation "%~dp0app\\daylist.cjs" '+(ai?'':'--tools-only ')+'--open',
  'if errorlevel 1 (','  echo Extract the complete ZIP before opening LocalDaybook.','  pause',')',''
].join('\r\n'));
files['Open LocalDaybook.cmd']=cmd(false);
files['Optional local AI.cmd']=cmd(true);
files['Start here.txt']=strToU8([
  'LOCALDAYBOOK    /    Windows x64','',
  'Extract the whole ZIP to a private folder outside cloud sync.',
  'For a meeting, open Demo.html. Choose Flower shop or Print shop.',
  'The preview clears on reload and needs no account or installation.','',
  'For a saved plan, double-click Open LocalDaybook.cmd. Leave the window open.',
  'Create your own vault and keep the passphrase safe. There is no reset.',
  'The vault is encrypted. Your original spreadsheets and exports are separate.',
  'Use Lock vault before stepping away. Press Ctrl+C in the window to quit.','',
  'The default launcher uses no AI model. Optional local AI.cmd can use an',
  'installed local Ollama model. No weights are included or downloaded.',
  'Always verify receipts and decisions with the original records.','',
  'A desktop browser is required. Node is included. Keep the app folder intact.'
].join('\r\n'));
await writeFile('release/LocalDaybook-Windows.zip',zipSync(files,{level:5,mtime:new Date(2020,0,1)}));
console.log('Portable Windows kit built from the explicit file list.');
