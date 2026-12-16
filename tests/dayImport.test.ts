import {describe,it,expect} from 'vitest';
import {readDelimited,likelyHeader,project,suggestions,checkLayout} from '../src/business/dayImport';
import {readSnapshot} from '../src/business/daySnapshot';
import {askDay} from '../src/business/dayAgent';
import {dispatchCheck} from '../src/business/dispatchCheck';

describe('guided onboarding',()=>{
  it('keeps reference numbers, skips private columns and interprets only collection amounts',()=>{
    const csv='\uFEFFMeal service\r\nMember Code,Member Name,Delivery area,Time,To Collect,Phone,Payment\r\n'+
      '007,"Red, Blue",East,12:30,"₹1,250.50",private value,9000\r\n\r\n7,Leaf,West,12:45,0,private,200';
    const rows=readDelimited(csv,',');
    const at=likelyHeader(rows);
    expect(at).toBe(1);
    const result=project(rows,at,suggestions(rows[at]),true);
    expect(result.roster).not.toMatch(/private|9000|200|Phone/);
    expect(result.stops).toMatchObject([{row:3,id:'007',name:'Red, Blue',collect:'₹1,250.50'},{row:5,id:'7',collect:'0'}]);
    const answer=askDay(dispatchCheck(result.roster,''),new Map(),'Show collections','2026-12-18');
    expect(answer.text).toContain('₹1,250.50');
    expect(answer.sources[0].row).toBe(3);
  });
  it('leaves conflicting or risky columns unassigned, supports a manual override and Hindi labels',()=>{
    expect(suggestions(['ID','Client ID','नाम','क्षेत्र','समय','Paid','Balance','Price','Payment','Total'])).toEqual([-1,2,3,4,-1]);
    const rows=readDelimited('Tag\tHouse\tPosition\tCOD amount\nA\tLeaf\tNorth\t100\nA\tGreen\tSouth\tcheck\n\tRed\tWest\t','\t');
    const match=project(rows,0,[0,1,2,-1,3]);
    expect(match.stops).toHaveLength(3);
    expect(match.issues).toHaveLength(2);
    expect(match.unclear).toBe(1);
    expect(match.stops[2].collect).toBe('');
    expect(()=>project(rows,0,[0,0,1,-1,-1])).toThrow();
    expect(()=>checkLayout({signature:'a'.repeat(64),columns:[-1,1,2,3,4]})).toThrow();
  });
  it.each(['ID,Name\nA,"x','ID,Name\nA,Leaf,unstable','ID,Name\nA,"leaf\nblue"','ID,Name\n,Leaf\nID,Name','ID,Name,Zone\n,,Total'])('rejects ambiguous or malformed data %s',csv=>{
    expect(()=>{
      const rows=readDelimited(csv,',');
      project(rows,0,suggestions(rows[0]),true);
    }).toThrow();
  });
  it('will not restore stale, duplicated or invented decisions',()=>{
    const day={format:'daylist-1' as const,sample:false,input:{shop:'Shop',date:'2026-12-20',roster:'ID|Name\nA|Leaf',updates:'#A skip'}};
    const d={index:0,outcome:'edit' as const,reason:'confirmed date',source:'#A skip'};
    expect(readSnapshot({...day,decisions:[d]}).prior.size).toBe(1);
    for(const decisions of [[d,d],[{...d,reason:''}],[{...d,source:'#A paid'}],[{...d,index:1}]])
      expect(()=>readSnapshot({...day,decisions})).toThrow();
  });
});
