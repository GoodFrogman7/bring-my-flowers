import {describe,expect,it} from 'vitest';
import {asksForRules,describeRules,validateRules} from '../src/business/dayRules';

describe('owner guidance',()=>{
  it('answers explicit policy questions without interpreting payment or change instructions',()=>{
    for (const q of ['Our rules','Show business rules','What is our payment policy?','नियम'])
      expect(asksForRules(q)).toBe(true);
    for (const q of ['#007 paid','skip tomorrow','Approve new rule','Message our rules'])
      expect(asksForRules(q)).toBe(false);
    const notes=validateRules({Change:' ',Payment:' Verify receipt. '});
    expect(notes).toEqual({Payment:'Verify receipt.'});
    expect(describeRules({notes,approved:'2026-12-19T00:00:00Z'})).toContain('Payment: Verify receipt.');
  });
  it.each([null,[],{Payment:true},{pay:'cash'},{Change:'x'.repeat(301)}])('rejects invalid rules %j',raw=>{
    expect(()=>validateRules(raw)).toThrow();
  });
});
