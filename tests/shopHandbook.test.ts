import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { lookupShopPolicy, SHOP_POLICY_TOPICS } from '../src/business/shopHandbook';

afterEach(() => vi.restoreAllMocks());

describe('shop handbook', () => {
  it('returns each shipped section on its own with its source', () => {
    for (const topic of SHOP_POLICY_TOPICS) {
      const { answer, source } = lookupShopPolicy(topic);
      expect(source).toMatch(/^Shop handbook · /);
      expect(answer).not.toMatch(/config\/shop-handbook|##|BUSINESS\.md/);
    }
    expect(lookupShopPolicy('replacement')).toEqual({
      answer: 'Bring My Flowers offers a 48-hour replacement policy.',
      source: 'Shop handbook · Replacement'
    });
    expect(lookupShopPolicy('holds').answer).toContain("one day's notice");
    expect(lookupShopPolicy('payment_reminders').answer).toContain('about 10 days later');
  });

  it('reads edits on the next lookup and supports Windows line endings', () => {
    const reads = vi.spyOn(fs, 'readFileSync')
      .mockReturnValueOnce('## Holds\r\n\r\nFirst rule.\r\n\r\n## Replacement\r\nOther rule.')
      .mockReturnValueOnce('## Holds\r\nEdited rule.');
    expect(lookupShopPolicy('holds').answer).toBe('First rule.');
    expect(lookupShopPolicy('holds').answer).toBe('Edited rule.');
    const [file] = reads.mock.calls[0];
    expect(path.isAbsolute(String(file))).toBe(true);
    expect(String(file)).toBe(path.resolve(__dirname, '../config/shop-handbook.md'));
  });

  it.each([
    '## Holds\nNo replacement section here.',
    '## Replacement\n',
    '## Replacement\nFirst wording.\n## Replacement\nDifferent wording.',
    '## Replacement\n' + 'a'.repeat(2001)
  ])('handles an unusable section without giving a partial rule', content => {
    vi.spyOn(fs, 'readFileSync').mockReturnValueOnce(content);
    expect(lookupShopPolicy('replacement').answer).toBe('Check the “Replacement” section of config/shop-handbook.md for this policy.');
  });
});
