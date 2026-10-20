import { describe, it, expect } from 'vitest';
import { openDb } from '../src/business/db';
import { insertGroupMessage } from '../src/business/groupUpdates';
import {
  ChatMessage, evidenceFor, loadStagedMessages, mentionsCustomer, mergeChats, parseWhatsAppExport, rowSimilarity
} from '../src/business/chatEvidence';

const NEERAJ = { id: '588', name: 'Neeraj Rathore', phones: ['9811110000'] };

describe('parseWhatsAppExport', () => {
  it('reads Android exports, joining continuation lines', () => {
    const messages = parseWhatsAppExport([
      '12/08/26, 9:41 pm - Sanjay: Hold Neeraj Rathore',
      'payment not received',
      '13/08/26, 10:02 am - Pooja: <Media omitted>'
    ].join('\n'));
    expect(messages).toEqual([{ date: '2026-08-12', sender: 'Sanjay', text: 'Hold Neeraj Rathore\npayment not received' }]);
  });

  it('reads iOS exports with seconds and brackets', () => {
    const messages = parseWhatsAppExport('[05/09/2026, 08:15:03 AM] Amit: Resume #588 from Sunday');
    expect(messages).toEqual([{ date: '2026-09-05', sender: 'Amit', text: 'Resume #588 from Sunday' }]);
  });
});

describe('mentionsCustomer', () => {
  it('matches a full name, first + last, an explicit id, or a phone', () => {
    expect(mentionsCustomer('hold neeraj rathore today', NEERAJ)).toBe(true);
    expect(mentionsCustomer('Hold Mr. Neeraj S Rathore', NEERAJ)).toBe(true);
    expect(mentionsCustomer('skip #588 this week', NEERAJ)).toBe(true);
    expect(mentionsCustomer('call 98111 10000 about delivery', NEERAJ)).toBe(true);
  });

  it('does not match a bare number or a first name alone', () => {
    expect(mentionsCustomer('collected 588 cash', NEERAJ)).toBe(false);
    expect(mentionsCustomer('Neeraj said ok', NEERAJ)).toBe(false);
  });
});

describe('evidenceFor', () => {
  const staged = (overrides: Partial<NonNullable<ChatMessage['staged']>>): ChatMessage => ({
    date: '2026-08-12', sender: 'staff', text: 'Hold Neeraj Rathore',
    staged: {
      messageId: 1, processed: true, classification: 'CUSTOMER_UPDATE', matchedCustomerId: '588',
      matchedOrderId: null, actionTaken: 'HOLD_ONE', escalated: false, resolved: false, ...overrides
    }
  });

  it('blames the layer that dropped the instruction', () => {
    expect(evidenceFor([staged({})], NEERAJ, '2026-08-14').code).toBe('APPLIED_TO_CUSTOMER');
    expect(evidenceFor([staged({ matchedCustomerId: '100' })], NEERAJ, '2026-08-14').code).toBe('APPLIED_ELSEWHERE');
    expect(evidenceFor([staged({ escalated: true, matchedCustomerId: null })], NEERAJ, '2026-08-14').code).toBe('IN_REVIEW_QUEUE');
    expect(evidenceFor([staged({ classification: 'NOTE', matchedCustomerId: null })], NEERAJ, '2026-08-14').code).toBe('TREATED_AS_NOTE');
    expect(evidenceFor([staged({ processed: false, classification: null })], NEERAJ, '2026-08-14').code).toBe('NOT_PROCESSED');
    expect(evidenceFor([{ date: '2026-08-12', sender: 'staff', text: 'Hold Neeraj Rathore' }], NEERAJ, '2026-08-14').code).toBe('NOT_STAGED');
  });

  it('only looks back from the delivery date', () => {
    expect(evidenceFor([staged({})], NEERAJ, '2026-08-11').code).toBe('NO_CHAT');
    expect(evidenceFor([staged({})], NEERAJ, '2026-08-30').code).toBe('NO_CHAT');
  });
});

describe('mergeChats and loadStagedMessages', () => {
  it('keeps export messages the bot never staged, dated in IST', () => {
    const db = openDb(':memory:');
    // 20:00 UTC on the 11th is 01:30 IST on the 12th
    insertGroupMessage(db, 'staff', 'Hold Neeraj Rathore', '2026-08-11T20:00:00.000Z');
    const stagedChats = loadStagedMessages(db);
    expect(stagedChats[0].date).toBe('2026-08-12');

    const merged = mergeChats(stagedChats, parseWhatsAppExport([
      '12/08/26, 1:30 am - Sanjay: Hold  Neeraj Rathore',
      '12/08/26, 9:00 am - Sanjay: Skip #588 this week'
    ].join('\n')));
    expect(merged.map(m => m.text)).toEqual(['Hold Neeraj Rathore', 'Skip #588 this week']);
    expect(merged[1].staged).toBeUndefined();
    db.close();
  });
});

describe('rowSimilarity', () => {
  it('is 2·common / (team + bot)', () => {
    expect(rowSimilarity(80, 80, 76)).toBeCloseTo(0.95);
    expect(rowSimilarity(0, 0, 0)).toBe(1);
  });
});
