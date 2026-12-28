import {describe, expect, it} from 'vitest';
import {appendRecords, Grid, newArchive} from '../src/business/discovery';
import {operate, runQueue, understand} from '../src/business/workQueue';

function grid(title: string, headers: string[], rows: string[][]): Grid {
  return {title, headers, rows: rows.map((cells, n) => ({row: n + 2, cells}))};
}

describe('LocalDaybook owner routines', () => {
  it('keeps a workshop queue separate from the next shop, even when IDs overlap', () => {
    const tickets = grid('Workshop', ['Ticket', 'Stage', 'Due Date'], [
      ['T01','Open','2027-01-15'], ['T02','Open','2027-01-18'],
      ['T03','Waiting','2027-01-16'], ['T04','Open','']
    ]);
    const stock = grid('Grocery', ['SKU', 'Stock', 'Reorder Point', 'Status'], [
      ['T01','2','3','Active'], ['T02','12','4','Active'], ['T03','0','2','Hold']
    ]);
    const service = {...understand(tickets, 0).suggestions[0], stage: 'Open', team: 'Workshop'};
    const replenish = {...understand(stock, 0).suggestions[0], stage: 'Active', team: 'Shop'};
    expect(service.kind).toBe('due');
    expect(replenish.kind).toBe('stock');
    const repairs = operate(newArchive([tickets]), {event:'enable', rule:service});
    const grocery = operate(newArchive([stock]), {event:'enable', rule:replenish});
    expect(runQueue(repairs, service, '2027-01-16', 1)).toMatchObject({
      active: [2], held: [{rows:[5]}], other: 2
    });
    const done = operate(grocery, {event:'done', number:1, row:2});
    expect(runQueue(done, replenish, '2027-01-16', 1)).toMatchObject({active:[], finished:[2]});
    const next = appendRecords(repairs, 0, grid('Workshop',tickets.headers,[['T05','Open','2027-01-16']]));
    expect(runQueue(next, service, '2027-01-16', 1).active).toEqual([2,6]);
    expect(runQueue(repairs, service, '2027-01-16', 1).active).toEqual([2]);
  });
});
