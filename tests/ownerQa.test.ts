import { afterEach, describe, expect, it, vi } from 'vitest';
import { createOwnerQa } from '../src/business/ownerQa';
import { GroupAssistant } from '../src/business/groupAssistant';
import { openDb } from '../src/business/db';
import { DashboardMessageSender } from '../src/bot/dashboardSender';
import { LocalOllamaError } from '../src/llm/localOllama';

const config = { endpoint: 'http://127.0.0.1:11434', model: 'llama3.2:3b', timeout: 30000 };

afterEach(() => vi.restoreAllMocks());

describe('owner assistant configuration', () => {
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

  it('requires an explicit provider selection before using a hosted service', () => {
    expect(createOwnerQa(config, { LLM_PROVIDER: 'openai', OPENAI_API_KEY: 'test' }).provider?.name).toBe('openai');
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
