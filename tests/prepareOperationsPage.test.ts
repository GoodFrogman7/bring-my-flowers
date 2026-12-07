import { describe, expect, it, vi } from 'vitest';
import * as vm from 'vm';
import ts from 'typescript';
import { PREPARE_HTML } from '../src/dashboard/preparePage';

/** Execute the actual page's state-transition functions with DOM/network doubles.
 * This is behavioral coverage, not a claim of visual/browser validation. */
function harness() {
 const script=PREPARE_HTML.match(/<script>([\s\S]*)<\/script>/)![1];
 const parsed=ts.createSourceFile('prepare-page.js',script,ts.ScriptTarget.ES2020,true,ts.ScriptKind.JS);
 const names=new Set(['operationStatus','updateFinalButton','updateOperationButtons','invalidateOperation','newRequestKey','previewCurrentOperation','confirmCurrentOperation']);
 const functions=parsed.statements.filter(node=>ts.isFunctionDeclaration(node)&&node.name&&names.has(node.name.text)).map(node=>node.getText(parsed));
 expect(functions).toHaveLength(names.size);
 const variables=parsed.statements.find(node=>ts.isVariableStatement(node)&&node.declarationList.declarations.some(d=>d.name.getText(parsed)==='operationDirty'))!.getText(parsed);
 const nodes=new Map<string,any>();
 const element=()=>({disabled:false,hidden:false,textContent:'',className:'',value:'',reportValidity:()=>true,append:vi.fn(),replaceChildren:vi.fn()});
 const node=(id:string)=>{if(!nodes.has(id))nodes.set(id,element());return nodes.get(id);};
 const input:any={kind:'NEW_ORDER',payload:{customerName:'Fixture Recipient',amount:650},sourceRef:'fixture-message:item-1',sourceText:'Synthetic instruction',reason:'Verified fixture',reviewer:'Fixture Reviewer'};
 const api=vi.fn();
 const context=vm.createContext({$:node,el:element,api,readOperation:()=>JSON.parse(JSON.stringify(input)),
  crypto:{randomUUID:vi.fn(()=> 'fixture-request-key-1')},state:{enabled:true,pending:0,unprocessed:0,legacyReviews:0},
  notice:vi.fn(),loadOperationHistory:vi.fn(async()=>{}),load:vi.fn(async()=>{}),JSON,Error});
 vm.runInContext(variables+'\n'+functions.join('\n'),context);
 const run=(source:string)=>vm.runInContext(source,context);
 const state=()=>run('({operationDirty,operationBusy,operationUnknown,operationApplied,operationPreview,operationRequestKey,operationNeedsReload})');
 return {api,input,node,run,state};
}
const preview={token:'a'.repeat(64),summary:'Create the reviewed fixture order',before:{},after:{amount:650}};

describe('prepare operation confirmation state',()=>{
 it('can create a stable request key on a LAN browser without randomUUID',()=>{
  const h=harness();h.run("crypto.randomUUID=undefined;crypto.getRandomValues=values=>{values.fill(7);return values;}");
  expect(h.run('newRequestKey()')).toBe('prepare-'+'07'.repeat(16));
 });
 it('invalidates a preview after edits and keeps finalization blocked',async()=>{
  const h=harness();h.api.mockResolvedValue(preview);
  h.run('invalidateOperation()');await h.run('previewCurrentOperation()');
  expect(h.state().operationPreview.token).toBe(preview.token);expect(h.node('finalize').disabled).toBe(true);
  h.input.payload.amount=700;h.run('invalidateOperation()');
  expect(h.state()).toMatchObject({operationDirty:true,operationPreview:null,operationRequestKey:null});
  expect(h.node('operation-confirm').disabled).toBe(true);expect(h.node('operation-unsaved').hidden).toBe(false);expect(h.node('finalize').disabled).toBe(true);
  await h.run('confirmCurrentOperation()');expect(h.api).toHaveBeenCalledTimes(1);
 });
 it('reuses the identical request after a lost apply response and saves only once',async()=>{
  const h=harness();const saved=new Map<string,unknown>();let writes=0,firstApply=true;
  h.api.mockImplementation(async(url:string,body:any)=>{
   if(url.endsWith('/preview'))return preview;
   if(!saved.has(body.requestKey)){saved.set(body.requestKey,JSON.parse(JSON.stringify(body)));writes++;}
   if(firstApply){firstApply=false;throw new TypeError('Failed to fetch after server commit');}
   return {operationId:1,targetId:'fixture-order',alreadyApplied:true};
  });
  h.run('invalidateOperation()');await h.run('previewCurrentOperation()');await h.run('confirmCurrentOperation()');
  expect(h.state()).toMatchObject({operationUnknown:true,operationDirty:true,operationRequestKey:'fixture-request-key-1'});
  expect(h.node('operation-fields').disabled).toBe(true);expect(h.node('operation-confirm').disabled).toBe(false);expect(h.node('finalize').disabled).toBe(true);
  await h.run('confirmCurrentOperation()');
  const attempts=h.api.mock.calls.filter(([url])=>String(url).endsWith('/apply'));
  expect(attempts).toHaveLength(2);expect(attempts[1][1]).toEqual(attempts[0][1]);expect(writes).toBe(1);
  expect(h.state()).toMatchObject({operationApplied:true,operationDirty:false,operationUnknown:false,operationPreview:null});
  expect(h.node('operation-confirm').hidden).toBe(true);expect(h.node('operation-fields').disabled).toBe(true);
  await h.run('confirmCurrentOperation()');expect(h.api.mock.calls.filter(([url])=>String(url).endsWith('/apply'))).toHaveLength(2);
 });
 it('discards a late preview result if the form revision changed',async()=>{
  const h=harness();let finish!:(value:typeof preview)=>void;
  h.api.mockImplementation(()=>new Promise(resolve=>{finish=resolve;}));
  h.run('invalidateOperation()');const pending=h.run('previewCurrentOperation()');expect(h.state().operationBusy).toBe(true);
  h.input.payload.amount=700;h.run('invalidateOperation()');finish(preview);await pending;
  expect(h.state()).toMatchObject({operationDirty:true,operationBusy:false,operationPreview:null,operationRequestKey:null});
  expect(h.node('operation-confirm').disabled).toBe(true);expect(h.node('finalize').disabled).toBe(true);
  expect(h.node('operation-status').textContent).toMatch(/changed while checking/);
 });
 it('does not send a changed payload with an old preview token even if an input event was missed',async()=>{
  const h=harness();h.api.mockResolvedValue(preview);h.run('invalidateOperation()');await h.run('previewCurrentOperation()');
  h.input.payload.amount=700;await h.run('confirmCurrentOperation()');
  expect(h.api).toHaveBeenCalledTimes(1);expect(h.state().operationPreview).toBeNull();expect(h.node('finalize').disabled).toBe(true);
 });
});
