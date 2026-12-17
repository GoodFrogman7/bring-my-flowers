import { afterEach, describe, expect, it, vi } from 'vitest';
import { createOwnerQa } from '../src/business/ownerQa';
import { GroupAssistant } from '../src/business/groupAssistant';
import { openDb } from '../src/business/db';
import { DashboardMessageSender } from '../src/bot/dashboardSender';
import { LocalOllamaError } from '../src/llm/localOllama';

const config = { endpoint: 'http://127.0.0.1:11434', model: 'llama3.2:3b', timeout: 30000 };

afterEach(() => vi.restoreAllMocks());

describe('owner assistant configuration', () => {
  it('preserves dated English and Hinglish sheet lookups during an outage without inventing unsupported filters', async () => {
    const db = openDb(':memory:');
    try {
      db.exec(`INSERT INTO customers(id,name) VALUES ('1','Mira Petal'),('2','Noor Fern'),('3','Ravi Bloom');
        INSERT INTO subscriptions(id,customer_id) VALUES (1,'1'),(2,'2'),(3,'3');
        INSERT INTO cycles(id,subscription_id) VALUES (1,1),(2,2),(3,3);
        INSERT INTO deliveries(cycle_id,planned_date) VALUES
          (1,'2026-12-07'),(1,'2026-12-08'),(2,'2026-12-08'),
          (1,'2026-12-06'),(2,'2026-12-06'),(3,'2026-12-06');`);
      const qa = createOwnerQa(config, { LLM_PROVIDER: 'ollama' });
      vi.spyOn(qa.localModel!, 'plan').mockRejectedValue(new LocalOllamaError('unavailable', 'offline'));
      const assistant = new GroupAssistant({ db, sender: new DashboardMessageSender(), groupJid: 'demo', ...qa });
      db.pragma('query_only = ON');
      const before = db.prepare('SELECT total_changes()').pluck().get();
      for (const [question, count, date] of [
        ['How many deliveries are due today?', '1 delivery', '2026-12-07'],
        ['Kal kitni deliveries hain?', '2 deliveries', '2026-12-08'],
        ['Kal kitni deliveries thi?', '3 deliveries', '2026-12-06'],
        ['How many deliveries were scheduled yesterday?', '3 deliveries', '2026-12-06']
      ]) {
        const answer = await assistant.answerDetailed(question, '2026-12-07');
        expect(answer.mode).toBe('local-tools (Ollama fallback: unavailable)');
        expect(answer.answer).toContain(`${count} on ${date}`);
        expect(answer.sources).toContain(`Delivery sheet · ${date}`);
      }
      for (const question of ['Kal deliveries?', 'Kal kitni deliveries hain before 10?', 'How many deliveries on 2026-02-30?']) {
        const answer = await assistant.answerDetailed(question, '2026-12-07');
        expect(answer.mode).toContain('fallback: unavailable');
        expect(answer.sources).toBeUndefined();
        expect(answer.answer).not.toContain('Sheet revenue');
      }
      expect(db.prepare('SELECT total_changes()').pluck().get()).toBe(before);
    } finally { db.close(); }
  });

  it('refuses unverified cash receipt totals before calling either model provider', async () => {
    const db = openDb(':memory:');
    try {
      const qa = createOwnerQa(config, { LLM_PROVIDER: 'ollama' });
      const plan = vi.spyOn(qa.localModel!, 'plan').mockRejectedValue(new LocalOllamaError('unavailable', 'offline'));
      const chat = vi.fn(async () => { throw new Error('Hosted inference must not be called'); });
      const assistant = new GroupAssistant({ db, sender: new DashboardMessageSender(), groupJid: 'demo', ...qa, provider: { name: 'cloud-test', chat } });
      db.pragma('query_only = ON');
      for (const question of ['How much cash did we actually collect yesterday?', 'How much did we collect yesterday?']) {
        const answer = await assistant.answerDetailed(question, '2026-12-07');
        expect(answer.mode).toBe('local-tools');
        expect(answer.answer).toContain('verified payment receipts');
        expect(answer.answer).not.toContain('₹');
        expect(answer.sources).toBeUndefined();
      }
      expect(plan).not.toHaveBeenCalled();
      expect(chat).not.toHaveBeenCalled();
    } finally { db.close(); }
  });

  it('answers the confirmed HDTNP definition without model inference or a change draft', async () => {
    const db = openDb(':memory:');
    try {
      db.exec("INSERT INTO customers(id,name) VALUES ('1','Mira Petal'); INSERT INTO subscriptions(customer_id,status) VALUES ('1','ACTIVE')");
      const qa = createOwnerQa(config, { LLM_PROVIDER: 'ollama' });
      const plan = vi.spyOn(qa.localModel!, 'plan').mockRejectedValue(new LocalOllamaError('unavailable', 'offline'));
      const assistant = new GroupAssistant({ db, sender: new DashboardMessageSender(), groupJid: 'demo', ...qa });
      db.pragma('query_only = ON');
      const before = db.prepare('SELECT total_changes()').pluck().get();
      const result = await assistant.answerDetailed('What does HDTNP mean?', '2026-12-07');
      expect(result.answer).toMatch(/hold did not pay/i);
      expect(result.sources).toContain('Shop handbook · Holds');
      expect(result.mode).toBe('local-tools');
      expect(result.draft).toBeUndefined();
      expect(plan).not.toHaveBeenCalled();
      expect(db.prepare('SELECT status FROM subscriptions').pluck().get()).toBe('ACTIVE');
      expect(db.prepare('SELECT COUNT(*) FROM group_messages').pluck().get()).toBe(0);
      expect(db.prepare('SELECT total_changes()').pluck().get()).toBe(before);
    } finally { db.close(); }
  });

  it('previews a direct hold even with the model offline, without changing the subscription', async () => {
    const db = openDb(':memory:');
    try {
      db.exec("INSERT INTO customers(id,name) VALUES ('1','Mira Petal'); INSERT INTO subscriptions(customer_id,status) VALUES ('1','ACTIVE')");
      const qa = createOwnerQa(config, { LLM_PROVIDER: 'ollama' });
      const plan = vi.spyOn(qa.localModel!, 'plan').mockRejectedValue(new LocalOllamaError('unavailable', 'offline'));
      const assistant = new GroupAssistant({ db, sender: new DashboardMessageSender(), groupJid: 'demo', ...qa });
      db.pragma('query_only = ON');
      const result = await assistant.answerDetailed('Hold Mira Petal', '2026-12-07');
      expect(result.draft).toBe('Hold Mira Petal');
      expect(result.mode).toBe('preview');
      expect(plan).not.toHaveBeenCalled();
      expect(db.prepare('SELECT status FROM subscriptions').pluck().get()).toBe('ACTIVE');
    } finally { db.close(); }
  });

  it('surfaces stale evidence and never invokes local or hosted inference for completed-delivery questions', async () => {
    const db = openDb(':memory:');
    try {
      db.exec(`INSERT INTO deliveries(planned_date,status) VALUES ('2026-12-06','PLANNED'),('2026-12-06','DELIVERED');
        INSERT INTO group_messages(received_at,message_text) VALUES ('2026-10-29T12:00:00Z','Private staff note');
        INSERT INTO delivery_log(customer_id,date,source) VALUES ('fixture','2026-08-11','older-feedback.xlsx');`);
      const qa = createOwnerQa(config, { LLM_PROVIDER: 'ollama' });
      const plan = vi.spyOn(qa.localModel!, 'plan').mockRejectedValue(new LocalOllamaError('unavailable', 'offline'));
      const chat = vi.fn(async () => { throw new Error('Cloud must not be called'); });
      const assistant = new GroupAssistant({ db, sender: new DashboardMessageSender(), groupJid: 'demo', ...qa, provider: { name: 'cloud-test', chat } });
      const answer = await assistant.answerDetailed('How many were actually delivered yesterday?', '2026-12-07');
      expect(answer.answer).toContain('Recorded DELIVERED status: 1');
      expect(answer.answer).toContain('Verified completed deliveries: unknown');
      expect(answer.answer).toContain('2026-10-29T12:00:00Z');
      expect(answer.answer).toContain('2026-08-11');
      expect(answer.answer).toContain('stale for daily operations');
      expect(answer.warnings?.join(' ')).toContain('39 calendar days old');
      expect(answer.dataAsOf).toBe('2026-12-07');
      expect(answer.sources).toContain('deliveries:2');
      expect(answer.answer).not.toContain('Private staff note');
      expect(plan).not.toHaveBeenCalled();
      expect(chat).not.toHaveBeenCalled();
      const fallback = await assistant.answerDetailed('Who owes us the most?', '2026-12-07');
      expect(fallback.mode).toContain('fallback');
      expect(fallback.answer).toContain('Source status as of 2026-12-07');
      expect(fallback.sources).toBeDefined();
      expect(chat).not.toHaveBeenCalled();
    } finally { db.close(); }
  });

  it('selects local inference by default, including on a PC with hosted API keys', () => {
    const qa = createOwnerQa(config, { OPENAI_API_KEY: 'test', ANTHROPIC_API_KEY: 'test' });
    expect(qa.localModel?.model).toBe(config.model);
    expect(qa.provider).toBeUndefined();
  });

  it('enables model-assisted owner chat independently from the intake classifier', () => {
    const old = { BUSINESS_USE_OLLAMA: '0' };
    expect(createOwnerQa(config, old).localModel).toBeUndefined();
    expect(createOwnerQa(config, { ...old, LLM_PROVIDER: 'ollama' }).localModel?.model).toBe(config.model);
    expect(createOwnerQa(config, { BUSINESS_USE_OLLAMA: '1', LLM_PROVIDER: 'tools' }).localModel).toBeUndefined();
  });

  it('never contacts hosted services, even with old settings or an injected provider', async () => {
    for (const provider of ['openai','anthropic']) {
      const qa = createOwnerQa(config, { LLM_PROVIDER: provider, OPENAI_API_KEY: 'test', ANTHROPIC_API_KEY: 'test' });
      expect(qa.provider).toBeUndefined();
      expect(qa.description).toMatch(/hosted owner chat disabled/);
    }
    const db = openDb(':memory:');
    try {
      const chat = vi.fn();
      const assistant = new GroupAssistant({db, sender: new DashboardMessageSender(), groupJid:'demo', provider:{name:'cloud-test', chat}});
      for (const q of ['Who owes us the most?', 'कितना बकाया है?', 'Tell me a joke']) {
        expect((await assistant.answerDetailed(q, '2026-12-07')).mode).toBe('local-tools');
      }
      expect(chat).not.toHaveBeenCalled();
    } finally { db.close(); }
    const invalid = createOwnerQa({ ...config, endpoint: 'https://outside.example' }, {
      LLM_PROVIDER: 'ollama', OPENAI_API_KEY: 'test'
    });
    expect(invalid.provider).toBeUndefined();
    expect(invalid.localModel).toBeUndefined();
  });

  it('does not substitute current balances or a daily sheet for an unsupported financial report', async () => {
    const db = openDb(':memory:');
    try {
      const assistant = new GroupAssistant({ db, sender: new DashboardMessageSender(), groupJid: 'demo' });
      for (const question of ['How much did we collect yesterday?', 'What was profit for all deliveries?']) {
        const reply = await assistant.answerDetailed(question, '2026-12-07');
        expect(reply.mode).toBe('local-tools');
        expect(reply.answer).not.toContain('₹');
        expect(reply.sources).toBeUndefined();
      }
    } finally {
      db.close();
    }
  });

  it('answers locally during a model outage and retries the next question', async () => {
    const db = openDb(':memory:');
    try {
      const qa = createOwnerQa(config, { LLM_PROVIDER: 'ollama' });
      const plan = vi.spyOn(qa.localModel!, 'plan')
        .mockRejectedValueOnce(new LocalOllamaError('unavailable', 'offline'))
        .mockResolvedValueOnce({ action: 'lookup', calls: [{ name: 'get_pending_collections', input: {} }] });
      const assistant = new GroupAssistant({ db, sender: new DashboardMessageSender(), groupJid: 'demo', ...qa });
      const first = await assistant.answerDetailed('Who owes us the most?', '2026-12-07');
      expect(first.mode).toContain('fallback');
      expect(first.answer).toMatch(/no pending|₹0/i);
      const second = await assistant.answerDetailed('Who owes us the most?', '2026-12-07');
      expect(second.mode).toBe('ollama');
      expect(second.sources?.length).toBeGreaterThan(0);
      expect(plan).toHaveBeenCalledTimes(2);
    } finally {
      db.close();
    }
  });
});
