import {describe, expect, it} from 'vitest';
import {dispatchCheck, parseStops, reviewCounts} from '../src/business/dispatchCheck';

const list = 'ID\tName\tCollect\n007\tNoor Fern\t0\n7\tMira Petal\t250\nK-1\tDev Leaf\t\nK-2\tDev Leaf\t';
describe('Offline dispatch review', () => {
  it('keeps string IDs, zero/blank, line numbers, and the full update', () => {
    const run = dispatchCheck(list, 'Skip #007\n\n#7 paid 250, check first');
    expect(run.cases).toMatchObject([
      {line:1, kind:'Hold / skip', candidates:[{id:'007', collect:'0'}]},
      {line:3, kind:'Payment', source:'#7 paid 250, check first', candidates:[{id:'7',collect:'250'}]}
    ]);
    expect(run.stops[3].collect).toBe('');
  });
  it('surfaces conflicting ID/name, missing codes and all namesakes', () => {
    const run = dispatchCheck(list, 'Hold #7 for Noor Fern\n#19 Mira Petal\nSkip Dev Leaf\n#K-2 skip');
    expect(run.cases.map(c=>[c.kind,c.candidates.length])).toEqual([
      ['Identity',2],['Identity',1],['Identity',2],['Hold / skip',1]
    ]);
  });
  it('retains every named instruction, scope and unknown lines', () => {
    const run = dispatchCheck(list,'HDTNP:\r\nNoor Fern\r\n\r\n\r\n??\r\nCash collection:\r\nMira Petal');
    expect(run.cases.map(c => [c.line,c.kind,c.source])).toEqual([
      [2,'Hold / skip','HDTNP: Noor Fern'],[5,'Identity','??'],[7,'Payment','Cash collection: Mira Petal']
    ]);
  });
  it('keeps bad and duplicate identities as separate checks', () => {
    const run=dispatchCheck('ID|Name\n|Bee\nK|\n01|Elm\n01|Oak','hold #01');
    expect(run.stops).toHaveLength(4);
    expect(run.cases.map(c=>c.candidates.length)).toEqual([1,1,2,2]);
    expect(run.cases.every(c=>c.kind==='Identity')).toBe(true);
  });
  it.each(['ID|Phone\n7|555','ID|ID|Name\n7|7|M','ID|Name\nM','ID|Name\nID|Name','ID|Name\n"X|Y"',
    'ID|Name\nX X|Y', 'ID|Name', ''])('rejects inconsistent or unexpected data: %s', raw=>{
    expect(()=>parseStops(raw)).toThrow();
  });
  it('supports route-first onboarding but rejects oversized runs instead of truncating them',()=>{
    expect(dispatchCheck(list,' ').cases).toEqual([]);
    expect(()=>dispatchCheck(list,'X\n'.repeat(301))).toThrow();
  });
  it('counts decisions, not payments, and includes no identifiers, names, staff notes or messages',()=>{
    const check = dispatchCheck(list, '#007 away\n#7 paid 250');
    const decisions = new Map([[0,{outcome:'edit' as const,reason:'Confirmed Noor Fern 007'}]]);
    expect(reviewCounts(check,decisions,true)).toEqual({
      scope:'Fictional example',stops:4,checks:2,flaggedForEdit:1,markedUnchanged:0,unresolved:1
    });
    decisions.clear();
    expect(reviewCounts(check,decisions,false).unresolved).toBe(2);
  });
});
