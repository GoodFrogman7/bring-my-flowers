import {describe, expect, it} from 'vitest';
import {dispatchCheck,Decision} from '../src/business/dispatchCheck';
import {askDay,parsePlan,validatedHint} from '../src/business/dayAgent';
import {todayIST,addDays} from '../src/business/dates';

const run = dispatchCheck('ID|Name|Zone|Collect\n007|Fern|West|₹1,250.10\nX1|Birch|East|0\nX2|Birch|East|90\nK1|Sun|West|100\nK1|Moon|West|200\nU|Sky|South|',
  'Skip #007\n#U paid in cash\nBirch after 3pm');
const day=addDays(todayIST(),1);
const ask=(q:string, prior?:number, plan?:unknown)=>askDay(run,new Map(),q,day,prior,plan);

describe('local agent: source-bound, no writes',()=>{
  it('grounds hints in exact source text and fixed questions, never model-generated instructions',()=>{
    const text='Fern kal ghar pe koi nahi hai';
    const hint=validatedHint(text,{topic:'absence',quote:'ghar pe koi nahi hai'});
    expect(hint?.question).toContain('Confirm the date');
    expect(validatedHint(text,{topic:'payment',quote:'payment made'})).toBeNull();
    expect(validatedHint(text,{topic:'approve',quote:'Fern'})).toBeNull();
    expect(validatedHint(text,{topic:'absence',quote:'Fern',action:'HOLD'})).toBeNull();
  });
  it('links handoff questions to the source and keeps unresolved payments visible',()=>{
    const response=ask('Plan my day');
    expect(response.text).toContain('verify the receipt');
    expect(response.sources).toHaveLength(run.cases.length);
  });
  it('reports ambiguity before pending collections, then moves on with live decisions',()=>{
    const decisions=new Map<number,Decision>();
    expect(ask('What first?').sources).toEqual([expect.objectContaining({check:0})]);
    for(const i of [0,3]) decisions.set(i,{outcome:'edit',reason:'Call the dispatcher'});
    expect(askDay(run,decisions,'What first?',day).sources[0].check).toBe(2);
    expect(askDay(run,decisions,'Driver brief',day).text).toContain('2 flagged');
  });
  it('uses exact string IDs, asks for disambiguation, follows the selected row',()=>{
    const row=ask('#007').focus;
    expect(row).toBe(2);
    expect(ask('and their zone?',row).text).toContain('West');
    expect(ask('#7').tool).toBe('refuse');
    expect(ask('#K1').focus).toBeUndefined();
    expect(ask('Birch').sources).toHaveLength(2);
    expect(ask('and their zone?').tool).toBe('refuse');
    expect(ask('Fern #U').focus).toBeUndefined();
  });
  it('uses rupees with exact paise and excludes ambiguous IDs and blanks',()=>{
    expect(ask('Show collections').text).toContain('₹1,340.10');
    expect(ask('Show collections').text).toContain('3 excluded');
    expect(ask('East collections').text).toContain('₹90');
    expect(ask('By zone').text).toContain('East: 2');
    expect(ask('How many stops in West?').sources).toHaveLength(3);
    expect(ask('Show collections in South').text).toContain('No reliable subtotal');
    expect(ask('How much to collect from Plum?').tool).toBe('refuse');
    expect(ask('Show collections in Atlantis').tool).toBe('refuse');
  });
  it('answers Hinglish without trusting a divergent generated tool',()=>{
    expect(ask('kiski delivery rokni hai?',undefined,{tool:'zones'}).tool).toBe('holds');
    expect(ask('पहले क्या देखूं?').tool).toBe('next');
    expect(ask('kal kitni deliveries hain?').text).toContain('6 planned stops');
  });
  it('falls back to local model routing only on unrecognized read-only questions',()=>{
    expect(ask('How is my run spread geographically?',undefined,{tool:'zones'}).tool).toBe('zones');
    expect(parsePlan({tool:'zones',answer:'total 1'})).toBe('unknown');
    expect(parsePlan({tool:'pay'})).toBe('unknown');
    expect(ask('Who actually paid?',undefined,{tool:'money'}).tool).toBe('refuse');
    expect(ask('Today delivery?',undefined,{tool:'route'}).tool).toBe('refuse');
  });
  it('previews instructions without executing them or changing the route',()=>{
    const snapshot=JSON.stringify(run);
    expect(ask('Skip #007 this week').draft).toBe('Skip #007 this week');
    expect(ask('Mark #007 paid',undefined,{tool:'money'}).tool).toBe('refuse');
    expect(JSON.stringify(run)).toEqual(snapshot);
  });
});

describe('filtered collection identity',()=>{
  it('quarantines an ID repeated outside the selected area without losing valid rows',()=>{
    const fixture=dispatchCheck('ID|Name|Zone|Collect\n07|Lime|East|250\n07|Pear|West|120\n7|Ash|West|17.25','');
    const east=askDay(fixture,new Map(),'East collections',day);
    const west=askDay(fixture,new Map(),'West collections',day);
    expect(east.text).toContain('No reliable subtotal');
    expect(west.text).toContain('₹17.25');
    expect(west.text).toContain('1 excluded');
    expect(west.sources.map(s=>s.row).sort()).toEqual([3,4]);
  });
  it.each(['#007अ','＃007','#007\u200b8','#007 #०७'])('does not accept a partial ID: %s',tag=>{
    const fixture=dispatchCheck('ID|Name\n007|Fern',tag+' paid');
    expect(fixture.cases.find(c=>c.line===1)?.kind).toBe('Identity');
    expect(ask(tag).tool).toBe('refuse');
  });
});
