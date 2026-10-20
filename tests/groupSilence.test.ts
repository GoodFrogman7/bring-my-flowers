import { describe, it, expect } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { GROUP_POSTING_PAUSED, groupSendBlocked, isGroupJid } from '../src/bot/groupSilence';
import { WhatsAppBot } from '../src/bot/whatsapp';
import { groupNightlySummaryEnabled, groupSheetSendEnabled } from '../src/scheduler/groupUpdates';

const GROUP = '120363000000000000@g.us';

describe('group posting pause', () => {
  it('is on until sheets reach the accuracy target', () => {
    expect(GROUP_POSTING_PAUSED).toBe(true);
  });

  it('blocks group JIDs only', () => {
    expect(isGroupJid(GROUP)).toBe(true);
    expect(isGroupJid('919999999999@s.whatsapp.net')).toBe(false);
    expect(groupSendBlocked(GROUP)).toBe(true);
    expect(groupSendBlocked('919999999999@s.whatsapp.net')).toBe(false);
    expect(groupSendBlocked(GROUP, false)).toBe(false);
  });

  it('overrides the .env switches for the nightly sheet and summary', () => {
    const env = { GROUP_SHEET_SEND: '1', GROUP_NIGHTLY_SUMMARY: '1' };
    expect(groupSheetSendEnabled(env)).toBe(false);
    expect(groupNightlySummaryEnabled(env)).toBe(false);
    expect(groupSheetSendEnabled(env, false)).toBe(true);
    expect(groupNightlySummaryEnabled(env, false)).toBe(true);
  });
});

describe('WhatsAppBot transport guard', () => {
  function connectedBot(): { bot: WhatsAppBot; socketSends: string[] } {
    const socketSends: string[] = [];
    const bot = new WhatsAppBot(path.join(os.tmpdir(), 'bmf-no-session'));
    // Stand in for a live Baileys socket without connecting to WhatsApp.
    Object.assign(bot as unknown as Record<string, unknown>, {
      connected: true,
      sock: { sendMessage: async (jid: string) => { socketSends.push(jid); } }
    });
    return { bot, socketSends };
  }

  it('refuses every group send, text and documents, but still reaches personal chats', async () => {
    const { bot, socketSends } = connectedBot();
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bmf-silence-'));
    const file = path.join(dir, 'sheet.xlsx');
    fs.writeFileSync(file, 'x');

    expect(await bot.sendMessage(GROUP, 'hello group')).toBe(false);
    expect(await bot.sendDocument(GROUP, file, 'sheet')).toBe(false);
    expect(await bot.sendMessageToMultiple([GROUP], 'hello again')).toBeUndefined();
    expect(socketSends).toHaveLength(0);

    expect(await bot.sendMessage('919999999999', 'hello owner')).toBe(true);
    expect(socketSends).toEqual(['919999999999@s.whatsapp.net']);
    fs.rmSync(dir, { recursive: true, force: true });
  });
});
