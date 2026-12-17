import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { openDb, BusinessDb } from '../src/business/db';
import { answerBusinessTermQuestion, answerLocalQuestion } from '../src/business/localAgent';
import { runLocalTool } from '../src/business/localToolResults';

const today = '2026-07-14';
let db: BusinessDb;
beforeEach(() => {
  db = openDb(':memory:');
  db.exec(`
    INSERT INTO customers (id,name,zone) VALUES ('101','Riya Example','Zone A');
    INSERT INTO subscriptions (id,customer_id,package_name,pack_amount,status)
      VALUES (1,'101','Bliss',1450,'ACTIVE');
    INSERT INTO cycles (id,subscription_id,payment_status,collect) VALUES (1,1,'PENDING',1450);
  `);
});
afterEach(() => db.close());

function lookup(name: string, input: Record<string, unknown> = {}) {
  return { action: 'lookup', calls: [{ name, input }] };
}

function scripted(raw: unknown) {
  return { plan: vi.fn(async (_system: string, _prompt: string, _schema: Record<string, unknown>) => raw) };
}

describe('owner local agent', () => {
  it('keeps Hindi and Hinglish references exact and refuses unverified receipts without model help', async () => {
    const model = scripted(lookup('get_deliveries'));
    db.exec("INSERT INTO subscriptions(id,customer_id,status) VALUES (8,'101','HOLD'); INSERT INTO cycles(id,subscription_id,payment_status,collect) VALUES(8,8,'PENDING',55);");
    db.pragma('query_only = ON');
    const ask = (q:string, history:string[]=[])=>answerLocalQuestion(model, {db,today}, q, history);
    const first = '#101 ka kitna baaki hai?';
    for (const reply of [await ask(first), await ask('और उनका बकाया कितना है?', [first])]) {
      expect(reply.answer).toContain('₹1,450');
      expect(reply.answer).toContain('₹55');
      expect(reply.sources).toEqual(['Customer register · #101']);
    }
    expect((await ask('और उनका बकाया कितना है?', ['#101 #102'])).answer).toContain('#ID');
    expect((await ask('क्या पैसे मिल गए?', [first])).answer).toContain('रसीद');
    expect(model.plan).not.toHaveBeenCalled();
  });

  it.each(['Hold Riya Example', 'Please hold Riya Example', 'Skip one week for Riya Example', 'HDTNP\nRiya Example'])
    ('routes explicit staff instructions to a read-only preview without inference: %s', async question => {
      const model = scripted(lookup('get_shop_policy', { topic: 'holds' }));
      db.pragma('query_only = ON');
      const before = db.prepare('SELECT total_changes() writes').get();
      const result = await answerLocalQuestion(model, { db, today }, question);
      expect(result.mode).toBe('preview');
      expect(result.draft).toBe(question);
      expect(model.plan).not.toHaveBeenCalled();
      expect(db.prepare('SELECT total_changes() writes').get()).toEqual(before);
      expect(db.prepare('SELECT status FROM subscriptions').pluck().get()).toBe('ACTIVE');
    });

  it('keeps a hold policy question on the lookup path', async () => {
    const model = scripted(lookup('get_shop_policy', { topic: 'holds' }));
    const answer = await answerLocalQuestion(model, { db, today }, 'Hold policy');
    expect(answer.sources).toContain('Shop handbook · Holds');
    expect(answer.draft).toBeUndefined();
    expect(model.plan).toHaveBeenCalledOnce();
  });

  it.each(['What does HDTNP mean?', 'What does HDTNP stand for?', 'What is HDTNP?',
    'Define HDTNP', 'Explain HDTNP', 'Meaning of HDTNP', 'HDTNP meaning?', 'hdtnp?',
    'HDTNP ka matlab?', 'Please explain HDTNP'])
    ('resolves confirmed terminology from the handbook before a wrong model selection: %s', async question => {
      const model = scripted(lookup('get_shop_policy', { topic: 'flower_selection' }));
      db.pragma('query_only = ON');
      const before = db.prepare('SELECT total_changes() writes').get();
      const result = await answerLocalQuestion(model, { db, today }, question);
      expect(result.answer).toContain('hold did not pay');
      expect(result.sources).toEqual(['Shop handbook · Holds']);
      expect(result.draft).toBeUndefined();
      expect(model.plan).not.toHaveBeenCalled();
      expect(db.prepare('SELECT total_changes() writes').get()).toEqual(before);
    });

  it.each(['HDTNP\nRiya Example', 'Why is Riya Example HDTNP?',
    'What does HDTNP mean? Hold Riya Example', 'What does HDTNP mean and how much does Riya owe?'])
    ('does not replace a customer request or mixed question with just a term definition: %s', question => {
      expect(answerBusinessTermQuestion({ db, today }, question)).toBeNull();
    });

  it.each(['How many were actually delivered yesterday?', 'How many deliveries have we completed yesterday?', 'Did we deliver yesterday?', 'Kal kitni deliveries hui thi?'])
    ('uses deterministic completion evidence without model inference: %s', async question => {
      db.exec(`INSERT INTO deliveries(cycle_id,planned_date,status) VALUES
        (1,'2026-07-13','PLANNED'),(1,'2026-07-13','PLANNED'),(1,'2026-07-13','DELIVERED');
        INSERT INTO delivery_log(customer_id,date,source) VALUES ('101','2026-07-13','blank.xlsx#13-07-26');`);
      const model = scripted(lookup('get_deliveries'));
      const result = await answerLocalQuestion(model, { db, today }, question);
      expect(model.plan).not.toHaveBeenCalled();
      expect(result.mode).toBe('local-evidence');
      expect(result.answer).toContain('PLANNED status: 2');
      expect(result.answer).toContain('Recorded DELIVERED status: 1');
      expect(result.answer).toContain('Raw feedback rows: 1; blank outcome rows: 1');
      expect(result.answer).toContain('Verified completed deliveries: unknown');
      expect(result.sources).toContain('Delivery evidence · 2026-07-13');
      expect(result.sources).toContain('deliveries:3');
    });

  it.each(['How many were delivered?', 'Actually delivered on 2026-02-30?', 'Pooja final sheet on 7 July?',
    'Delivered on 2026-07-13 and 2026-07-14?', 'Kal kitni delivered?'])
    ('asks for an unambiguous real date without inference or a today fallback: %s', async question => {
      const model = scripted(lookup('get_deliveries', { date: 'today' }));
      const result = await answerLocalQuestion(model, { db, today }, question);
      expect(model.plan).not.toHaveBeenCalled();
      expect(result.sources).toBeUndefined();
      expect(result.answer).toMatch(/YYYY-MM-DD/);
      expect(result.answer).not.toContain('Recorded DELIVERED status:');
    });

  it('keeps final-sheet absence and unsupported questions explicit', async () => {
    const model = scripted({ action: 'unsupported', calls: [] });
    const final = await answerLocalQuestion(model, { db, today }, 'Compare Pooja final sheet today');
    expect(final.answer).toContain('Pooja’s final sheet is not established');
    expect(model.plan).not.toHaveBeenCalled();
    const unknown = await answerLocalQuestion(model, { db, today }, 'What is the meaning of life?');
    expect(unknown.sources).toBeUndefined();
    expect(unknown.answer).toMatch(/beyond the available/);
    expect(model.plan).toHaveBeenCalledOnce();
  });

  it('does not reinterpret actual cash receipts as delivery evidence', async () => {
    const model = scripted(lookup('get_pending_collections'));
    const answer = await answerLocalQuestion(model, { db, today }, 'How much money was actually received yesterday?');
    expect(answer.sources).toBeUndefined();
    expect(answer.answer).toMatch(/verified payment receipts/);
    expect(answer.answer).not.toContain('Recorded DELIVERED');
  });

  it('answers compound questions using rendered tool results, with one local inference and sources', async () => {
    const calls = [
      { name: 'get_pending_collections', input: { limit: 1 } },
      { name: 'get_review_queue', input: {} }
    ];
    const model = scripted({ action: 'lookup', calls });
    db.pragma('query_only = ON');
    const result = await answerLocalQuestion(model, { db, today }, 'Who owes us the most, and what needs review?');
    const facts = calls.map(call => runLocalTool({ db, today }, call.name, call.input));
    expect(result).toEqual({ mode: 'ollama', answer: facts.map(fact => fact.answer).join('\n\n'), sources: facts.map(fact => fact.source) });
    expect(result.answer).toContain('Riya Example');
    expect(model.plan).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(model.plan.mock.calls)).not.toContain('Riya Example');
    expect(model.plan.mock.calls[0][2]).toMatchObject({ type: 'object', properties: { calls: { maxItems: 3 } } });
  });

  it('uses just the recent questions for follow-ups and rejects an invented customer', async () => {
    const model = scripted(lookup('find_customer', { name: 'Riya', field: 'balance' }));
    const history = ['discard this', 'Which orders are due?', 'What is Riya’s next delivery?'];
    const reply = await answerLocalQuestion(model, { db, today }, 'And how much does she owe?', history);
    expect(reply.answer).toContain('1,450');
    expect(JSON.parse(model.plan.mock.calls[0][1]).previousQuestions).toEqual(history.slice(-2));
    const ambiguous = await answerLocalQuestion(model, { db, today }, 'And her balance?', []);
    expect(ambiguous.answer).toMatch(/which customer/i);
    expect(ambiguous.sources).toBeUndefined();
  });

  it('grounds relative dates to the shop date and treats Hinglish past and future separately', async () => {
    const model = scripted(lookup('get_deliveries', { date: 'today' }));
    const ask = (q: string) => answerLocalQuestion(model, { db, today }, q);
    expect((await ask('Kal kitni deliveries hain?')).answer).toContain('2026-07-15');
    expect((await ask('Kal kitni deliveries thi?')).answer).toContain('2026-07-13');
    expect((await ask('Deliveries the day after tomorrow?')).answer).toContain('2026-07-16');
    expect((await ask('How much delivery money today?')).answer).toContain(today);
  });

  it('supplies a self-contained date-only follow-up to small models', async () => {
    const model = scripted(lookup('get_deliveries', {}));
    const reply = await answerLocalQuestion(model, { db, today }, 'And tomorrow?', ['How many deliveries are due today?']);
    expect(JSON.parse(model.plan.mock.calls[0][1]).currentQuestion).toBe('How many deliveries are due on 2026-07-15?');
    expect(reply.sources?.join(' ')).toContain('2026-07-15');
  });

  it('uses the stated shop date even if the model copies the prompt label as a date', async () => {
    const model = scripted(lookup('get_deliveries', { date: 'todayIST' }));
    const question = 'How many deliveries are due today?';
    expect((await answerLocalQuestion(model, { db, today }, question)).sources).toEqual([`Delivery sheet · ${today}`]);
    const followUp = await answerLocalQuestion(model, { db, today }, 'And tomorrow?', [question]);
    expect(followUp.sources).toEqual(['Delivery sheet · 2026-07-15']);
    const invalid = await answerLocalQuestion(model, { db, today }, 'Deliveries on 2026-02-31?');
    expect(invalid.sources).toBeUndefined();
  });

  it('discards invented dates and uses each tool’s own date default, while honoring an actual follow-up date', async () => {
    const ask = (tool: string, question: string, history?: string[]) =>
      answerLocalQuestion(scripted(lookup(tool, { date: '2040-01-01' })), { db, today }, question, history);
    expect((await ask('get_deliveries', 'May I see the delivery sheet?')).sources).toEqual([expect.stringContaining(today)]);
    expect((await ask('get_procurement', 'What flowers should we buy?', ['Deliveries yesterday?'])).sources)
      .toEqual([expect.stringContaining('2026-07-15')]);
    expect((await ask('get_deliveries', 'And how much should we collect then?', ['Deliveries yesterday?'])).sources)
      .toEqual([expect.stringContaining('2026-07-13')]);
  });

  it('preserves both requested days and both independent questions when the model drops one', async () => {
    const compare = await answerLocalQuestion(scripted(lookup('get_deliveries', { date: 'today' })), { db, today }, 'Compare deliveries today and tomorrow');
    expect(compare.sources).toHaveLength(2);
    expect(compare.answer).toContain(today);
    expect(compare.answer).toContain('2026-07-15');
    const combined = await answerLocalQuestion(scripted(lookup('get_procurement', { date: 'tomorrow' })), { db, today },
      'What flowers should we buy tomorrow and who owes us the most?');
    expect(combined.sources).toHaveLength(2);
    expect(combined.answer).toContain('Riya Example');
    expect(combined.answer).toContain('2026-07-15');
  });

  it('scopes collections to named zones and individuals even if the model asks for the whole ledger', async () => {
    db.exec(`
      INSERT INTO customers (id,name,zone) VALUES ('202','Second Example','Zone B');
      INSERT INTO subscriptions (id,customer_id,status) VALUES (2,'202','ACTIVE');
      INSERT INTO cycles (id,subscription_id,payment_status,collect) VALUES (2,2,'PENDING',2400);
    `);
    const model = scripted(lookup('get_pending_collections'));
    const zoned = await answerLocalQuestion(model, { db, today }, 'Who owes us money in Zone A?');
    expect(zoned.answer).toContain('1,450');
    expect(zoned.answer).not.toMatch(/Second Example|3,850/);
    const named = await answerLocalQuestion(model, { db, today }, 'How much does Riya owe?');
    expect(named.sources?.join(' ')).toContain('#101');
    expect(named.answer).not.toContain('Second Example');
  });

  it('declines reports that need a date range, a historical ledger, receipts or a stock count', async () => {
    for (const [question, tool] of [
      ['What was the total delivery revenue last month?', 'get_deliveries'],
      ['How much did Riya owe last month?', 'get_pending_collections'],
      ['What was pending yesterday?', 'get_pending_collections'],
      ['How much cash did we actually receive?', 'get_pending_collections'],
      ['How many roses are in stock?', 'get_procurement']
    ]) {
      const reply = await answerLocalQuestion(scripted(lookup(tool)), { db, today }, question);
      expect(reply.sources, question).toBeUndefined();
      expect(reply.answer, question).not.toMatch(/₹/);
    }
  });

  it('passes original staff text through the preview parser without staging an update', async () => {
    db.pragma('query_only = ON');
    const model = scripted({ action: 'preview', calls: [] });
    const reply = await answerLocalQuestion(model, { db, today }, 'Hold Riya Example');
    expect(reply.draft).toBe('Hold Riya Example');
    expect(db.prepare('SELECT status FROM subscriptions').pluck().get()).toBe('ACTIVE');
    expect(db.prepare('SELECT count(*) FROM group_messages').pluck().get()).toBe(0);
  });

  it('distinguishes unsupported facts and filters from a malformed plan', async () => {
    const model = scripted(lookup('get_deliveries'));
    const unavailable = await answerLocalQuestion(model, { db, today }, 'What was the net profit on deliveries today?');
    expect(unavailable.answer).toMatch(/beyond the available/i);
    expect(model.plan).not.toHaveBeenCalled();
    const ask = (raw: unknown) => answerLocalQuestion(scripted(raw), { db, today }, 'How are our deliveries?');
    expect((await ask(lookup('get_deliveries', { profit: true }))).answer).toMatch(/beyond the available/i);
    expect((await ask({ action: 'unsupported', calls: [] })).sources).toBeUndefined();
    await expect(ask({ action: 'lookup', calls: [], answer: '₹5,000 profit' })).rejects.toMatchObject({ kind: 'invalid' });
    await expect(ask(lookup('write_payment'))).rejects.toMatchObject({ kind: 'invalid' });
    await expect(ask({ action: 'lookup', calls: Array(4).fill({ name: 'get_review_queue', input: {} }) }))
      .rejects.toMatchObject({ kind: 'invalid' });
    await expect(ask({ action: 'preview', calls: [{ name: 'find_customer', input: {} }] }))
      .rejects.toMatchObject({ kind: 'invalid' });
  });
});
