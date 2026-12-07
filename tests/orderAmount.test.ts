import { describe, expect, it } from 'vitest';
import { extractOrderAmount } from '../src/business/orderAmount';
import { insertGroupMessage, parseOneOffOrder, previewGroupUpdate, processGroupMessages } from '../src/business/groupUpdates';
import { openDb } from '../src/business/db';
import { dueRows } from '../src/business/delSheet';

describe('explicit order prices', () => {
  it.each([
    ['Bouquet of 659', 659], ['basket for 1250', 1250], ['Amount: ₹1,250.50', 1250.5],
    ['Send bouquet 700/- tomorrow', 700], ['Send bouquet for Rs. 800 tomorrow', 800],
    ['Amount 0', 0], ['Bouquet of 659\nAmount 659', 659], ['Paytm paid 700', 700],
    ['Arrangement for INR 1,00,000', 100000],
  ])('preserves the explicit value in %s', (text, value) => {
    expect(extractOrderAmount(text)).toEqual({ value, status: 'known' });
  });

  it.each(['bouquet of 12 roses', 'bouquet of 10 pink lilies', 'Bouquet for Maya\nPhone 9000000001',
    'Send 6 flowers on 12/9/26 to Sector 42', 'Amount pending'])('does not invent a price from %s', text => {
    expect(extractOrderAmount(text)).toEqual({ value: null, status: 'missing' });
  });

  it.each(['Amount -10', 'Amount 1,2', 'Amount 700.123', 'Amount 1000000',
    'Amount 700-800', 'Amount 700 to 800', 'Amount 700/800', 'Amount 1 250',
    'bouquet Rs 700-800', 'UPI paid 200 advance', 'Amount 700 partial',
    'Amount 700/- to 800/-', 'Bouquet for Rs 700 to Rs 800', 'Amount 700 – ₹800',
    'UPI paid 200\nAdvance only, collect 500', 'Amount 700 + 50', 'Amount 700 * 2'])('rejects invalid amount %s', text => {
    expect(extractOrderAmount(text)).toEqual({ value: null, status: 'invalid' });
  });

  it('retains differing prices or partial-payment amounts for review', () => {
    expect(extractOrderAmount('Bouquet of 659\nAmount 650')).toEqual({ value: null, status: 'conflicting' });
    expect(extractOrderAmount('Amount 700\nUPI paid 200')).toEqual({ value: null, status: 'conflicting' });
  });

  it('allows an explicit price followed by a quantity on the next line', () => {
    expect(extractOrderAmount('Amount 700\n12 red roses')).toEqual({ value: 700, status: 'known' });
  });
});

const date = '2026-09-11';
const order = (price: string) => `From Sam Fixture tomorrow\n${price}\nTo\nMaya Fixture, flat 1201, Tower 18, Sector 49\nMobile no - 9000000001`;

describe('priced staff order intake', () => {
  it('carries an explicit bouquet price into one order and its generated sheet exactly once', async () => {
    const db = openDb(':memory:', { dataMigrations: false });
    try {
      const source = order('Bouquet of 659');
      const preview = await previewGroupUpdate(db, source, date);
      expect(preview.answer).toContain('₹659');
      expect(db.prepare('SELECT COUNT(*) n FROM one_time_orders').get()).toEqual({ n: 0 });
      insertGroupMessage(db, 'fixture-staff', source, `${date}T10:00:00.000Z`, { externalMessageId: 'price-fixture' });
      expect((await processGroupMessages(db, date)).oneOffOrders).toBe(1);
      expect((await processGroupMessages(db, date)).processed).toBe(0);
      expect(db.prepare('SELECT amount,description FROM one_time_orders').get()).toEqual({ amount: 659, description: source });
      expect(dueRows(db, '2026-09-12')).toEqual([expect.objectContaining({ pack: 659, collect: 659 })]);
    } finally { db.close(); }
  });

  it.each(['Bouquet of 12 roses', 'Bouquet of 659\nAmount 650'])('keeps incomplete/conflicting prices in review: %s', async price => {
    const db = openDb(':memory:', { dataMigrations: false });
    try {
      const source = order(price);
      const parsed = parseOneOffOrder(source, date);
      expect(parsed.amount).toBeNull();
      expect(parsed.missing.join(' ')).toContain('order amount');
      expect((await previewGroupUpdate(db, source, date)).answer).toMatch(/Review.*order amount/);
      insertGroupMessage(db, 'fixture-staff', source, `${date}T10:00:00.000Z`);
      expect(await processGroupMessages(db, date)).toMatchObject({ oneOffOrders: 0, customerUpdates: 0 });
      expect(db.prepare('SELECT COUNT(*) n FROM one_time_orders').get()).toEqual({ n: 0 });
      expect(db.prepare('SELECT message_text FROM group_messages').get()).toEqual({ message_text: source });
      expect(db.prepare('SELECT escalated,resolved_at FROM group_update_log').get()).toEqual({ escalated: 1, resolved_at: null });
    } finally { db.close(); }
  });

  it.each(['No payment received', 'Do not send if no payment', 'Do not ask for payment', 'UPI paid 200 advance',
    'UPI paid 200\nAdvance only, collect 500'])('does not turn %s into a free or fully paid order', async payment => {
    const db = openDb(':memory:', { dataMigrations: false });
    try {
      const source = order(`Bouquet of 12 roses\n${payment}`);
      expect(parseOneOffOrder(source, date).missing.length).toBeGreaterThan(0);
      insertGroupMessage(db, 'fixture-staff', source, `${date}T10:00:00.000Z`);
      expect((await processGroupMessages(db, date)).oneOffOrders).toBe(0);
      expect(db.prepare('SELECT COUNT(*) n FROM one_time_orders').get()).toEqual({ n: 0 });
    } finally { db.close(); }
  });

  it('keeps an explicit complimentary instruction distinct from a missing payable price', () => {
    expect(parseOneOffOrder(order('Bouquet of 12 roses\nComplimentary'), date)).toMatchObject({ amount: 0, paymentStatus: 'COMPLIMENTARY', missing: [] });
    expect(parseOneOffOrder(order('Bouquet of 12 roses\nNot complimentary'), date).amount).toBeNull();
  });
});
