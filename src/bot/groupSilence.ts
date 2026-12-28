/**
 * The bot posts nothing to any WhatsApp group (no delivery sheet, summary or
 * reply) until its sheets match the team's own on about 95% of rows, measured
 * with scripts/replay-accuracy.ts (see docs/ACCURACY.md). Group messages are
 * still read and stored for the nightly run and the dashboard.
 *
 * Enforced in the WhatsApp transport, so no scheduler, reply or future code
 * path can post by accident. Deliberately not an .env switch: resuming is a
 * code change and a redeploy.
 */
export const GROUP_POSTING_PAUSED = true;

/** WhatsApp group JIDs end in @g.us; personal chats use @s.whatsapp.net. */
export function isGroupJid(jid: string): boolean {
  return /@g\.us$/i.test(jid.trim());
}

/** True when a send to this recipient must be dropped. */
export function groupSendBlocked(to: string, paused: boolean = GROUP_POSTING_PAUSED): boolean {
  return paused && isGroupJid(to);
}
