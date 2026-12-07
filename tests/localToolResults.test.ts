import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDb } from '../src/business/db';
import { runLocalTool, validateLocalToolCall } from '../src/business/localToolResults';
import { answerWithLocalTools } from '../src/business/qaAgent';
import { qaToolDefinitions, QaToolContext } from '../src/business/qaTools';

let ctx: QaToolContext;
const today = '2026-07-14';

beforeEach(() => {
  const db = openDb(':memory:');
  ctx = { db, today };
  db.exec(`
    INSERT INTO customers (id, name, zone, address) VALUES
      ('401', 'Jaya Lane', 'North', '71 Cedar Lane'), ('402', 'Jaya Reed', 'South', '22 Green Lane');
    INSERT INTO subscriptions (id, customer_id, package_name, pack_amount, day) VALUES
      (1, '401', 'Bliss', 1450, 'Tuesday'), (2, '402', 'Joy', 1950, 'Tuesday');
    INSERT INTO cycles (id, subscription_id, per_delivery_revenue, payment_status, collect) VALUES
      (1, 1, 362.50, 'PENDING', 1250.50), (2, 2, 487.50, 'PENDING', 1950);
    INSERT INTO deliveries (cycle_id, planned_date) VALUES (1, '2026-07-15'), (2, '2026-07-15');
    INSERT INTO restrictions (customer_id, flower) VALUES ('401', 'Lily');
    INSERT INTO pack_recipes VALUES ('bliss', 16, '{"mode":"pick_one","groups":[{"flowers":["Sunflower","Asiatic"],"stems":3}]}');
    INSERT INTO flowers (name, class, cost_per_bunch, sticks_per_bunch) VALUES ('Rose','SEASONAL',200,10);
  `);
});

afterEach(() => ctx.db.close());

describe('local owner tools', () => {
  it('requires a real explicit evidence date and renders source freshness without exposing chat text', () => {
    for (const input of [{}, { date: '0000-01-01' }, { date: '2026-02-30' }, { date: 'tomorrow', zone: 'North' }]) {
      expect(() => validateLocalToolCall('get_delivery_evidence', input)).toThrow();
    }
    ctx.db.prepare('INSERT INTO group_messages (received_at,message_text) VALUES (?,?)').run('2026-06-01T12:00:00Z', 'Private text not requested');
    const result = runLocalTool(ctx, 'get_source_freshness', {});
    expect(result.answer).toContain('2026-06-01T12:00:00Z');
    expect(result.answer).not.toContain('Private text');
    expect(result.sources).toContain('group_messages:1');
    expect(result.warnings?.join(' ')).toContain('stale for daily operations');
    expect(runLocalTool(ctx, 'get_delivery_evidence', { date: 'tomorrow' }).answer).toContain('2026-07-15');
  });

  it('rejects unknown calls, unknown parameters, malformed dates and broad lookups before reading data', () => {
    const cases: Array<[string, Record<string, unknown>]> = [
      ['record_payment', {}], ['toString', {}], ['get_business_overview', { query: 'anything' }],
      ['get_deliveries', { date: '2026-02-29' }], ['get_deliveries', { date: '2026-13-01' }],
      ['get_deliveries', { date: 'Monday' }], ['get_deliveries', { limit: 1.5 }],
      ['get_pending_collections', { limit: '2' }], ['get_pending_collections', { limit: 51 }],
      ['get_procurement', { zone: 'North' }], ['find_customer', {}], ['find_customer', { name: ' ' }],
      ['find_customer', { name: '%a%' }], ['find_customer', { name: '_' }], ['find_customer', { name: 'Jaya', field: 'all' }],
      ['get_pack_recipe', Object.create({ name: 'Bliss' })]
    ];
    for (const [name, args] of cases) expect(() => validateLocalToolCall(name, args)).toThrow();
    expect(() => validateLocalToolCall('get_deliveries', { date: '2028-02-29' })).not.toThrow();
    expect(qaToolDefinitions().every(tool => tool.parameters.additionalProperties === false)).toBe(true);
  });

  it('keeps full sheet totals when the list is limited and filters the rows and totals together', () => {
    ctx.db.pragma('query_only = ON');
    const all = runLocalTool(ctx, 'get_deliveries', { date: 'tomorrow', limit: 1 });
    expect(all.source).toBe('Delivery sheet · 2026-07-15');
    expect(all.answer).toContain('2 deliveries on 2026-07-15');
    expect(all.answer).toContain('Sheet revenue ₹850');
    expect(all.answer).toContain('Showing 1 of 2.');
    const north = runLocalTool(ctx, 'get_deliveries', { date: 'tomorrow', zone: 'north' });
    expect(north.answer).toContain('1 delivery on 2026-07-15');
    expect(north.answer).toContain('₹362.5');
    expect(north.answer).not.toContain('Jaya Reed');
    const pending = runLocalTool(ctx, 'get_pending_collections', { limit: 1 });
    expect(pending.answer).toContain('₹3,200.5 pending');
    expect(pending.answer).toContain('#402 Jaya Reed');
    expect(pending.answer).not.toContain('#401');
    expect(runLocalTool(ctx, 'get_pending_collections', { zone: 'NORTH' }).answer).toContain('₹1,250.5 pending');
  });

  it('asks for a customer ID before showing private fields for a partial-name match', () => {
    ctx.db.pragma('query_only = ON');
    const ambiguous = runLocalTool(ctx, 'find_customer', { name: 'Jaya', field: 'balance' });
    expect(ambiguous.answer).toMatch(/#401 Jaya Lane/);
    expect(ambiguous.answer).toMatch(/#402 Jaya Reed/);
    expect(ambiguous.answer).not.toMatch(/₹|Green Lane|Cedar Lane/);
    const balance = runLocalTool(ctx, 'find_customer', { name: '#401', field: 'balance' });
    expect(balance.source).toBe('Customer register · #401');
    expect(balance.answer).toContain('Pending balance ₹1,250.5.');
    expect(balance.answer).not.toContain('Cedar Lane');
    expect(runLocalTool(ctx, 'find_customer', { name: '#401', field: 'address' }).answer).toContain('71 Cedar Lane');
    expect(runLocalTool(ctx, 'find_customer', { name: 'Jaya Lane', field: 'restrictions' }).answer).toContain('Lily');
  });

  it('omits held deliveries from the next active booking and retains the recorded debt', () => {
    ctx.db.prepare("UPDATE subscriptions SET status = 'HOLD' WHERE id = 1").run();
    const answer = runLocalTool(ctx, 'find_customer', { name: '401' }).answer;
    expect(answer).toContain('hold');
    expect(answer).toContain('No upcoming active delivery');
    expect(answer).toContain('₹1,250.5');
  });

  it('grounds pack composition and procurement in stored recipes, prices and manual assignment counts', () => {
    ctx.db.pragma('query_only = ON');
    const pack = runLocalTool(ctx, 'get_pack_recipe', { name: 'Bliss' });
    expect(pack.answer).toContain('16 stems in a seasonal week.');
    expect(pack.answer).toContain('choose one group');
    expect(pack.answer).toContain('3 × (Sunflower or Asiatic)');
    expect(runLocalTool(ctx, 'get_pack_recipe', { name: 'Unlisted' }).answer).toContain('No local pack recipe');
    const buys = runLocalTool(ctx, 'get_procurement', {});
    expect(buys.source).toBe('Procurement sheet · 2026-07-15');
    expect(buys.answer).toContain('Rose · 16 stems, 2 bunches · ₹400');
    expect(buys.answer).toContain('1 delivery for manual flower assignment.');
  });

  it('reports the true review count when the list is capped', () => {
    const add = ctx.db.prepare("INSERT INTO group_messages (message_text) VALUES ('Clarify address')");
    const review = ctx.db.prepare(`
      INSERT INTO group_update_log (message_id, classification, escalated, escalation_reason) VALUES (?, 'UNCLEAR', 1, 'Missing address')
    `);
    for (let i = 0; i < 33; i++) review.run(add.run().lastInsertRowid);
    ctx.db.pragma('query_only = ON');
    const queue = runLocalTool(ctx, 'get_review_queue', {});
    expect(queue.answer).toContain('33 updates awaiting review');
    expect(queue.answer).toContain('Showing 5 of 33.');
    expect(queue.answer).toContain('Missing address');
  });

  it('uses the named customer for offline profile, address and next-delivery requests', () => {
    for (const request of [
      'When is Jaya Lane’s next delivery?', 'When is Jaya Lane getting her next delivery?',
      'When will Jaya Lane receive her delivery?', 'Next delivery for #401'
    ]) {
      const answer = answerWithLocalTools(ctx, request);
      expect(answer).toContain('#401 Jaya Lane');
      expect(answer).toContain('Next scheduled delivery 2026-07-15');
      expect(answer).not.toContain('Jaya Reed');
    }
    expect(answerWithLocalTools(ctx, 'Find customer #401')).toContain('Pending balance');
    expect(answerWithLocalTools(ctx, 'What is Jaya Lane’s address?')).toContain('71 Cedar Lane');
    expect(answerWithLocalTools(ctx, 'Show customer Jaya')).toContain('Use a customer ID');
  });

  it('keeps date and zone scopes in deterministic replies and asks for a supported scope when necessary', () => {
    expect(answerWithLocalTools(ctx, 'Any pending payments?')).toContain('₹3,200.5');
    expect(answerWithLocalTools(ctx, 'Pending payments summary')).toContain('₹3,200.5');
    expect(answerWithLocalTools(ctx, 'What’s in the Bliss pack?')).toContain('16 stems');
    expect(answerWithLocalTools(ctx, 'What is our replacement policy?')).toContain('48');
    expect(answerWithLocalTools(ctx, 'How many deliveries tomorrow in North?')).toContain('1 delivery on 2026-07-15 in north');
    expect(answerWithLocalTools(ctx, 'How many deliveries on 2026-07-15?')).toContain('2 deliveries on 2026-07-15');
    expect(answerWithLocalTools(ctx, 'How many deliveries on 2026-02-30?')).toMatch(/real date/i);
    expect(answerWithLocalTools(ctx, 'Any pending payments in North last month?')).not.toContain('₹');
    expect(answerWithLocalTools(ctx, 'How many deliveries in North last month?')).not.toContain('deliveries on');
  });
});
