import fs from 'node:fs';
import path from 'node:path';

export const SHOP_POLICY_TOPICS = ['subscriptions', 'flower_selection', 'holds', 'replacement', 'payment_reminders'] as const;
export type ShopPolicyTopic = typeof SHOP_POLICY_TOPICS[number];

// Both src/business and the compiled dist/business sit two levels below config/.
const handbookPath = path.resolve(__dirname, '../../config/shop-handbook.md');
const MAX_HANDBOOK_BYTES = 64 * 1024;
const MAX_SECTION_CHARS = 2000;

export function lookupShopPolicy(topic: ShopPolicyTopic): { answer: string; source: string } {
  if (!SHOP_POLICY_TOPICS.includes(topic)) throw new Error('Unknown shop policy topic.');
  const title = (topic[0].toUpperCase() + topic.slice(1)).replace(/_/g, ' ');
  const source = `Shop handbook · ${title}`;
  const unavailable = { answer: `Check the “${title}” section of config/shop-handbook.md for this policy.`, source };
  let text: string;
  try {
    if (fs.statSync(handbookPath).size > MAX_HANDBOOK_BYTES) return unavailable;
    text = fs.readFileSync(handbookPath, 'utf8').replace(/\r\n?/g, '\n');
  } catch {
    return unavailable;
  }

  const sections = text.split(/^##[ \t]+/m).slice(1);
  const matches = sections.filter(section => section.split('\n', 1)[0].trim().toLowerCase() === title.toLowerCase());
  if (matches.length !== 1) return unavailable;
  const answer = matches[0].split('\n').slice(1).join('\n').trim();
  // A truncated rule could omit a condition that changes the policy.
  return answer && answer.length <= MAX_SECTION_CHARS ? { answer, source } : unavailable;
}
