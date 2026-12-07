import { describe, expect, it } from 'vitest';
import { exportLearningDataset, LearningExample, validateLearningExamples } from '../src/ai/learning';

function example(overrides: Record<string, unknown> = {}): LearningExample {
  return {
    id: 'delivery-today', groupId: 'daily-deliveries', question: 'How many deliveries are due today?',
    context: { shopDate: '2026-12-07', timezone: 'Asia/Kolkata' },
    expected: { action: 'lookup', calls: [{ name: 'get_deliveries', input: { date: 'today' } }] },
    reviewedBy: 'Reviewer A', reviewedAt: '2026-12-07T16:00:00Z',
    deidentified: true, approved: true,
    sourceRefs: ['private-review-manifest:12'], ...overrides
  } as LearningExample;
}

describe('reviewed learning examples', () => {
  it('exports only messages, with no review identity or source references, and never claims training readiness', () => {
    const dataset = exportLearningDataset([example()]);
    const all = dataset.train + dataset.validation + dataset.test;
    const messages = JSON.parse(all).messages;
    expect(messages.map((message: { role: string }) => message.role)).toEqual(['system', 'user', 'assistant']);
    expect(messages[0].content).toContain('2026-12-07');
    expect(messages[0].content).toContain('Asia/Kolkata');
    expect(JSON.parse(messages[1].content)).toEqual({ question: 'How many deliveries are due today?', previousQuestions: [] });
    expect(JSON.parse(messages[2].content)).toEqual(example().expected);
    expect(all).not.toContain('Reviewer A');
    expect(all).not.toContain('private-review-manifest');
    expect(dataset.summary).toMatchObject({ examples: 1, groups: 1, readyForTraining: false });
    expect(dataset.summary.notes.join(' ')).toContain('does not train');
  });

  it('rejects the whole export if any record is unapproved, not deidentified or missing its reviewer', () => {
    for (const edit of [{ approved: false }, { deidentified: false }, { approved: 'true' }, { reviewedBy: '' }]) {
      expect(() => exportLearningDataset([
        example(), example({ id: 'another', question: 'How many deliveries tomorrow?', ...edit })
      ])).toThrow();
    }
  });

  it('rejects impossible calendar dates and timestamps instead of rolling them into another day', () => {
    for (const reviewedAt of ['0000-12-07T12:00:00Z', '2026-02-30T12:00:00Z', '2026-12-07T24:00:00Z', '2026-12-07', '2026-12-07T11:60:00Z']) {
      expect(() => validateLearningExamples([example({ reviewedAt })])).toThrow(/timestamp/);
    }
    for (const date of ['0000-12-07', '2026-02-29', '2026-13-01', '2026-12-32', 'next Tuesday']) {
      expect(() => validateLearningExamples([example({ expected: {
        action: 'lookup', calls: [{ name: 'get_deliveries', input: { date } }]
      } })])).toThrow(/date/);
    }
    expect(validateLearningExamples([example({ expected: {
      action: 'lookup', calls: [{ name: 'get_deliveries', input: { date: '2028-02-29' } }]
    } })])[0].reviewedAt).toBe('2026-12-07T16:00:00.000Z');
  });

  it('requires the shop date and timezone context rather than inferring it from review time', () => {
    for (const context of [undefined, {}, { shopDate: '0000-12-07', timezone: 'Asia/Kolkata' },
      { shopDate: '2026-02-30', timezone: 'Asia/Kolkata' },
      { shopDate: '2026-12-07', timezone: 'America/New_York' },
      { shopDate: '2026-12-07' }, { shopDate: 'tomorrow', timezone: 'Asia/Kolkata' }]) {
      expect(() => validateLearningExamples([example({ context })])).toThrow(/context/);
    }
  });

  it('preserves the date and follow-up context needed to learn tomorrow as an absolute date', () => {
    const expected = { action: 'lookup', calls: [{ name: 'get_deliveries', input: { date: '2026-12-08' } }] };
    const dataset = exportLearningDataset([example({
      question: 'And tomorrow?', expected,
      context: { shopDate: '2026-12-07', timezone: 'Asia/Kolkata', previousQuestions: ['How many deliveries are due today?'] },
      reviewedAt: '2026-12-20T16:00:00Z'
    })]);
    const exported = dataset.train + dataset.validation + dataset.test;
    const messages = JSON.parse(exported).messages;
    expect(messages[0].content).toContain('Shop date: 2026-12-07. Timezone: Asia/Kolkata.');
    expect(messages[0].content).toContain('read-only');
    expect(JSON.parse(messages[1].content)).toEqual({
      question: 'And tomorrow?', previousQuestions: ['How many deliveries are due today?']
    });
    expect(JSON.parse(messages[2].content)).toEqual(expected);
    expect(exported).not.toContain('2026-12-20');
    expect(exported).not.toContain('private-review-manifest');
  });

  it('rejects oversized, malformed or additional unreviewed context fields', () => {
    for (const previousQuestions of ['text', ['one', 'two', 'three'], ['x'.repeat(501)], [42], ['']]) {
      expect(() => validateLearningExamples([example({ context: {
        shopDate: '2026-12-07', timezone: 'Asia/Kolkata', previousQuestions
      } })])).toThrow(/previousQuestions/);
    }
    expect(() => validateLearningExamples([example({ context: {
      shopDate: '2026-12-07', timezone: 'Asia/Kolkata', rawChat: 'Not reviewed'
    } })])).toThrow(/unsupported field rawChat/);
  });

  it('rejects mutation tools, unknown fields, invalid arguments, and invented answer text', () => {
    const plans: unknown[] = [
      { action: 'lookup', calls: [{ name: 'write_payment', input: {} }] },
      { action: 'lookup', calls: [{ name: 'get_deliveries', input: { sql: 'DROP TABLE customers' } }] },
      { action: 'lookup', calls: [{ name: 'get_deliveries', input: { limit: '5' } }] },
      { action: 'lookup', calls: [{ name: 'get_deliveries', input: { limit: 51 } }] },
      { action: 'lookup', calls: [{ name: 'get_deliveries', input: { zone: { name: 'North' } } }] },
      { action: 'lookup', calls: [{ name: 'get_deliveries', input: { zone: '%' } }] },
      { action: 'lookup', calls: [{ name: 'find_customer', input: {} }] },
      { action: 'lookup', calls: [{ name: 'get_shop_policy', input: {} }] },
      { action: 'lookup', calls: [{ name: 'find_customer', input: { name: 'Mira', field: 'paid_today' } }] },
      { action: 'lookup', calls: [] },
      { action: 'lookup', calls: Array(4).fill({ name: 'get_review_queue', input: {} }) },
      { action: 'lookup', calls: [{ name: 'get_review_queue', input: {} }], answer: 'Everything delivered' },
      { action: 'preview', calls: [{ name: 'get_review_queue', input: {} }] },
      { action: 'apply', calls: [] }
    ];
    for (const expected of plans) expect(() => validateLearningExamples([example({ expected })])).toThrow();
  });

  it('preserves preview, clarify and unsupported labels with no mutation call', () => {
    for (const action of ['preview', 'clarify', 'unsupported']) {
      const [checked] = validateLearningExamples([example({ expected: { action, calls: [] } })]);
      expect(checked.expected).toEqual({ action, calls: [] });
    }
  });

  it('rejects duplicate IDs and normalized duplicate questions even when placed in different groups', () => {
    expect(() => exportLearningDataset([
      example(), example({ id: 'DELIVERY-TODAY', question: 'Which orders are due?' })
    ])).toThrow(/Duplicate example ID/);
    expect(() => exportLearningDataset([
      example(), example({ id: 'another', groupId: 'separate', question: '  HOW many deliveries are due TODAY! ' })
    ])).toThrow(/duplicate/);
    expect(() => exportLearningDataset([
      example({ question: 'And tomorrow?', context: {
        shopDate: '2026-12-07', timezone: 'Asia/Kolkata', previousQuestions: ['How many deliveries today?']
      } }),
      example({ id: 'another', groupId: 'separate', question: ' AND tomorrow!', context: {
        shopDate: '2026-12-07', timezone: 'Asia/Kolkata', previousQuestions: [' HOW MANY deliveries today! ']
      } })
    ])).toThrow(/duplicate/);
  });

  it('allows the same follow-up in different subjects or dates while retaining its group split', () => {
    const questions = [
      { id: 'delivery-follow-up', shopDate: '2026-12-07', previous: 'How many deliveries today?', tool: 'get_deliveries', date: '2026-12-08' },
      { id: 'procurement-follow-up', shopDate: '2026-12-07', previous: 'What flowers should we buy today?', tool: 'get_procurement', date: '2026-12-08' },
      { id: 'later-delivery-follow-up', shopDate: '2026-12-08', previous: 'How many deliveries today?', tool: 'get_deliveries', date: '2026-12-09' }
    ].map(({ id, shopDate, previous, tool, date }) => example({
      id, groupId: 'date-follow-ups', question: 'And tomorrow?',
      context: { shopDate, timezone: 'Asia/Kolkata', previousQuestions: [previous] },
      expected: { action: 'lookup', calls: [{ name: tool, input: { date } }] }
    }));
    const dataset = exportLearningDataset(questions);
    expect(dataset.summary.examples).toBe(3);
    expect(dataset.summary.groups).toBe(1);
    expect(Object.values(dataset.summary.counts).sort()).toEqual([0, 0, 3]);
    const exported = (dataset.train + dataset.validation + dataset.test).trim().split('\n').map(line => JSON.parse(line));
    expect(new Set(exported.map(row => row.messages[0].content)).size).toBe(2);
    expect(new Set(exported.map(row => row.messages[1].content)).size).toBe(2);
  });

  it('keeps related cases together, assigns stable splits, and is independent of input order', () => {
    const examples = Array.from({ length: 150 }, (_, i) => example({
      id: `case-${i}`, groupId: `family-${Math.floor(i / 3)}`,
      question: `Fictional scenario number ${i}: which deliveries are due?`
    }));
    const dataset = exportLearningDataset(examples);
    expect(exportLearningDataset([...examples].reverse())).toEqual(dataset);
    const assigned = new Map<number, string>();
    for (const split of ['train', 'validation', 'test'] as const) {
      const rows = dataset[split].trim().split('\n').filter(Boolean).map(line => JSON.parse(line));
      expect(rows.length).toBe(dataset.summary.counts[split]);
      for (const row of rows) {
        const question = JSON.parse(row.messages[1].content).question;
        const id = Number(question.match(/number (\d+)/)[1]);
        const family = Math.floor(id / 3);
        if (assigned.has(family)) expect(assigned.get(family)).toBe(split);
        else assigned.set(family, split);
      }
    }
    expect(assigned.size).toBe(50);
    expect(dataset.summary.counts.train + dataset.summary.counts.validation + dataset.summary.counts.test).toBe(150);
    expect(new Set(assigned.values()).size).toBe(3);
  });

  it('canonicalizes group identity and rejects extra unreviewed raw data', () => {
    const checked = validateLearningExamples([example({ groupId: ' DAILY-DELIVERIES ' })]);
    expect(checked[0].groupId).toBe('daily-deliveries');
    expect(() => exportLearningDataset([example({ rawChat: 'Not approved for export' })])).toThrow(/unsupported field rawChat/);
    expect(() => exportLearningDataset([])).toThrow(/between 1 and/);
  });
});
