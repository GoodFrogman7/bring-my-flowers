import express from 'express';
import * as http from 'http';
import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import * as crypto from 'crypto';
import QRCode from 'qrcode';
import { BusinessDb } from '../business/db';
import { dueRows, writeDelSheetDetailed } from '../business/delSheet';
import { renewalsDue } from '../business/paymentRun';
import { formatGroupSummary } from '../business/groupUpdates';
import { addDays, todayIST } from '../business/dates';
import { primaryPhone } from '../business/parse';
import { WhatsAppHealth } from '../bot/whatsapp';
import { DASHBOARD_HTML, LINK_HTML, LOGIN_HTML } from './page';
import { ARCHITECTURE_HTML } from './architecture';
import {
  BusinessOpsRunResult,
  groupNightlySummaryEnabled,
  groupSheetSendEnabled,
  ownerSheetDmEnabled
} from '../scheduler/groupUpdates';
import logger from '../utils/logger';

/**
 * Owner console: deliveries, pending collections, the manual-review queue,
 * pasted update intake, sheet downloads, optional WhatsApp link/status, and a
 * chat box wired to the same Q&A chain as the WhatsApp group.
 *
 * Binds to 127.0.0.1 only by default. Setting CONSOLE_PASSWORD binds the LAN
 * instead (reachable from a phone on the same WiFi) and requires a
 * password-gated session cookie on every route.
 */

export interface DashboardOptions {
  db: BusinessDb;
  answer: (question: string, today: string) => Promise<string>;
  /** Preferred when set: its result includes the answer mode shown in the chat. */
  answerDetailed?: (question: string, today: string) => Promise<{ answer: string; mode: string }>;
  port: number;
  delSheetDir?: string;
  today?: () => string;
  qaMode?: string;
  /** Live WhatsApp health from the Baileys bot (optional for sandbox/dev). */
  getWhatsAppHealth?: () => WhatsAppHealth | null;
  sessionPath?: string;
  updatesGroupJid?: string | null;
  /** Primary input mode for the owner console. WhatsApp is optional in dashboard mode. */
  inputMode?: 'whatsapp' | 'dashboard';
  /** Safe manual fallback/primary intake for staff updates. */
  manualUpdates?: {
    stage: (text: string) => number;
    apply: () => Promise<BusinessOpsRunResult>;
  };
}

const DASHBOARD_ICON_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128">
  <rect width="128" height="128" rx="28" fill="#1a2e28"/>
  <path d="M64 28c8 12 10 24 5.5 32.5C81 57 93 59 102 68c-12 2-22-.8-29.5-7 2.8 10 .9 21-7.5 34.5-8.4-13.5-10.3-24.5-7.5-34.5C50.5 67.2 40.5 70 28.5 68c9-9 21-11 32.5-7.5C56 52 58 40 64 28z" fill="#f3d9c4"/>
  <circle cx="64" cy="62" r="8" fill="#c45c6a"/>
</svg>`;

const SESSION_COOKIE = 'bmf_session';
const SESSION_MAX_AGE_MS = 90 * 24 * 60 * 60 * 1000;
// The login page and the PWA metadata it links to must load before sign-in.
const PUBLIC_PATHS = new Set(['/login', '/api/login', '/icon.svg', '/manifest.webmanifest']);
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_UPDATE_CHARS = 12000;
// Network interfaces that never carry phone traffic.
const VIRTUAL_INTERFACE = /vEthernet|Loopback|WSL|Virtual|Hyper-V|Docker/i;

function suggestedAction(classification: string, reason: string): string {
  const r = reason.toLowerCase();
  if (r.includes('ambiguous')) return 'Pick the correct customer in your Master sheet / WhatsApp Updates, then mark handled.';
  if (r.includes('no customer')) return 'Confirm the name spelling or create the customer, then re-post a clear update.';
  if (r.includes('incomplete order') || r.includes('missing')) return 'Ask staff for phone, address, date, and product details in one message.';
  if (r.includes('combined')) return 'Split into separate Updates messages (one action each).';
  if (r.includes('dormant')) return 'Check with the customer/owner if still active — reply "renew <id>" to resume, or mark the subscription closed in the Master.';
  if (r.includes('subscription')) return 'Confirm pack and start day with the owner, then apply manually.';
  if (classification === 'UNCLEAR') return 'Clarify with staff in the Updates group, then mark handled.';
  return 'Handle in the Updates group or Master sheet, then mark handled.';
}

function parseCookies(header = ''): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i === -1) continue;
    const key = part.slice(0, i).trim();
    if (!key) continue;
    try {
      out[key] = decodeURIComponent(part.slice(i + 1).trim());
    } catch {
      // A malformed cookie must not take every route down; treat it as absent.
    }
  }
  return out;
}

const PENDING_TOTAL_SQL = `
  SELECT COALESCE(SUM(cy.collect), 0) AS n FROM cycles cy
  JOIN subscriptions s ON cy.subscription_id = s.id
  WHERE cy.payment_status = 'PENDING' AND cy.collect > 0 AND s.status = 'ACTIVE'
`;

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

function hostnameOf(host: string): string {
  return host.replace(/:\d+$/, '').toLowerCase();
}

/**
 * Cross-site guard. A POST whose Origin is another site is a forged request
 * (CSRF). Without a password the console is loopback-only, so any other Host
 * header means DNS rebinding and is refused too.
 */
function sameOriginGuard(loopbackOnly: boolean): express.RequestHandler {
  return (req, res, next) => {
    const host = req.headers.host ?? '';
    if (loopbackOnly && !LOOPBACK_HOSTS.has(hostnameOf(host))) {
      return sendError(res, 403, 'Forbidden host');
    }
    const origin = req.headers.origin;
    if (req.method !== 'GET' && req.method !== 'HEAD' && origin) {
      let originHost = '';
      try {
        originHost = new URL(origin).host;
      } catch {
        // unparseable Origin: treat as foreign
      }
      if (originHost.toLowerCase() !== host.toLowerCase()) {
        return sendError(res, 403, 'Cross-site request refused');
      }
    }
    next();
  };
}

function sendError(res: express.Response, status: number, error: string): void {
  res.status(status).json({ error });
}

function sendHtml(html: string): express.RequestHandler {
  return (_req, res) => {
    res.type('html').send(html);
  };
}

/** The ?date= query as a real calendar date, `fallback` when absent, null when malformed or impossible. */
function requestedDate(req: express.Request, fallback: string): string | null {
  const value = req.query.date;
  if (value === undefined) return fallback;
  if (typeof value !== 'string' || !ISO_DATE.test(value)) return null;
  const parsed = new Date(`${value}T00:00:00Z`);
  // An impossible day (2026-02-29) rolls over to another date; an impossible month is NaN.
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value ? value : null;
}

// Collect is '' when nothing is owed; totals and JSON both treat that as zero.
function collectAmount(collect: number | ''): number {
  return collect === '' ? 0 : collect;
}

export function startDashboard(options: DashboardOptions): http.Server {
  const { db, answer } = options;
  const today = options.today ?? todayIST;
  const delSheetDir = options.delSheetDir ?? './data';
  const sessionPath = options.sessionPath ?? './sessions';
  const inputMode = options.inputMode ?? 'whatsapp';
  const whatsappRequired = inputMode !== 'dashboard';
  const scalar = (sql: string): number => (db.prepare(sql).get() as { n: number }).n;
  let manualApplyInFlight = false;

  const app = express();
  app.use(express.json());

  // Without CONSOLE_PASSWORD the console stays on 127.0.0.1 with no login.
  const consolePassword = (process.env.CONSOLE_PASSWORD || '').trim();
  const mobileAccessEnabled = consolePassword.length > 0;
  const sessions = new Set<string>();
  app.use(sameOriginGuard(!mobileAccessEnabled));

  if (mobileAccessEnabled) {
    app.get('/login', sendHtml(LOGIN_HTML));
    app.post('/api/login', (req, res) => {
      const password = String(req.body?.password || '');
      if (password !== consolePassword) return sendError(res, 401, 'Wrong password');
      const token = crypto.randomBytes(24).toString('hex');
      sessions.add(token);
      res.cookie(SESSION_COOKIE, token, { httpOnly: true, sameSite: 'lax', maxAge: SESSION_MAX_AGE_MS });
      res.json({ ok: true });
    });
    app.use((req, res, next) => {
      if (PUBLIC_PATHS.has(req.path)) return next();
      const token = parseCookies(req.headers.cookie)[SESSION_COOKIE];
      if (token && sessions.has(token)) return next();
      if (req.path.startsWith('/api/')) return sendError(res, 401, 'Not signed in');
      return res.redirect('/login');
    });
  }

  const buildHealth = () => {
    const wa = options.getWhatsAppHealth?.() ?? null;
    const linked = wa?.linked ?? fs.existsSync(path.join(sessionPath, 'creds.json'));
    const connected = wa?.connected ?? false;
    const groupConfigured = Boolean(options.updatesGroupJid || wa?.updatesGroupJid);
    return {
      ok: !whatsappRequired || (connected && linked && groupConfigured),
      inputMode,
      whatsappRequired,
      manualUpdatesEnabled: Boolean(options.manualUpdates),
      whatsappConnected: connected,
      linked,
      phoneNumber: wa?.phoneNumber ?? null,
      updatesGroupConfigured: groupConfigured,
      updatesGroupJid: options.updatesGroupJid || wa?.updatesGroupJid || null,
      lastError: wa?.lastError ?? null,
      lastDisconnectStatus: wa?.lastDisconnectStatus ?? null,
      reconnectAttempts: wa?.reconnectAttempts ?? 0,
      hasQr: Boolean(wa?.latestQr),
      qaMode: options.qaMode ?? 'Local tools',
      ownerSheetDm: ownerSheetDmEnabled(),
      groupSheetSend: groupSheetSendEnabled(),
      groupNightlySummary: groupNightlySummaryEnabled()
    };
  };

  app.get('/', sendHtml(DASHBOARD_HTML));
  app.get('/link', sendHtml(LINK_HTML));
  app.get('/architecture', sendHtml(ARCHITECTURE_HTML));

  app.use('/assets', express.static(path.resolve('docs/assets')));

  app.get('/manifest.webmanifest', (_req, res) => {
    res.json({
      name: 'Bring My Flowers',
      short_name: 'BMF',
      description: 'Owner dashboard for Bring My Flowers deliveries and payments',
      start_url: '/',
      display: 'standalone',
      background_color: '#eef3f0',
      theme_color: '#1a2e28',
      icons: [{ src: '/icon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any' }]
    });
  });

  app.get('/icon.svg', (_req, res) => {
    res.type('image/svg+xml').send(DASHBOARD_ICON_SVG);
  });

  app.get('/api/health', (_req, res) => {
    res.json(buildHealth());
  });

  if (options.manualUpdates) {
    db.exec(`CREATE TABLE IF NOT EXISTS dashboard_receipts (
      request_id TEXT PRIMARY KEY,
      message_id INTEGER NOT NULL REFERENCES group_messages(id) ON DELETE CASCADE)`);
  }

  app.post('/api/updates', (req, res) => {
    const manualUpdates = options.manualUpdates;
    if (!manualUpdates) return sendError(res, 404, 'Manual updates are not enabled.');
    const text = typeof req.body?.text === 'string' ? req.body.text.trim() : '';
    if (!text) return sendError(res, 400, 'Paste an update before saving it.');
    if (text.length > MAX_UPDATE_CHARS) {
      return sendError(res, 400, 'That update is too long. Split it into smaller messages.');
    }
    const key = req.body?.requestId;
    if (key !== undefined && (typeof key !== 'string' || !/^[a-zA-Z0-9-]{12,80}$/.test(key))) {
      return sendError(res, 400, 'Invalid update identifier.');
    }
    try {
      // A retried save carries the same requestId; stage it only once.
      const result = db.transaction(() => {
        if (key) {
          const saved = db.prepare(`
            SELECT m.id, m.message_text FROM dashboard_receipts r
            JOIN group_messages m ON m.id = r.message_id WHERE r.request_id = ?
          `).get(key) as { id: number; message_text: string } | undefined;
          if (saved) return saved.message_text === text ? { id: saved.id, repeated: true } : null;
        }
        const id = manualUpdates.stage(text);
        if (key) db.prepare(`INSERT INTO dashboard_receipts VALUES (?, ?)`).run(key, id);
        return { id, repeated: false };
      }).immediate();
      if (!result) return sendError(res, 409, 'This identifier belongs to a different update.');
      res.status(result.repeated ? 200 : 201).json({ staged: true, id: result.id });
    } catch (error) {
      logger.error({ error }, 'Manual update staging failed');
      sendError(res, 500, 'Could not save the update — check the logs.');
    }
  });

  app.post('/api/updates/apply', async (_req, res) => {
    const manualUpdates = options.manualUpdates;
    if (!manualUpdates) return sendError(res, 404, 'Manual updates are not enabled.');
    if (manualApplyInFlight) {
      return sendError(res, 409, 'An update run is already in progress. Wait a moment and refresh.');
    }
    manualApplyInFlight = true;
    try {
      const result = await manualUpdates.apply();
      res.json({ ...result, summary: formatGroupSummary(result, today()) });
    } catch (error) {
      logger.error({ error }, 'Manual update apply failed');
      sendError(res, 500, 'Could not apply updates — check the logs.');
    } finally {
      manualApplyInFlight = false;
    }
  });

  app.get('/api/qr', async (_req, res) => {
    const wa = options.getWhatsAppHealth?.();
    if (!wa?.latestQr) {
      return sendError(res, 404, 'No QR available — WhatsApp may already be linked, or the bot is still starting.');
    }
    try {
      const dataUrl = await QRCode.toDataURL(wa.latestQr, { width: 320, margin: 2 });
      res.json({ qr: dataUrl, connected: wa.connected, linked: wa.linked });
    } catch (error) {
      logger.error({ error }, 'QR render failed');
      sendError(res, 500, 'Could not render QR');
    }
  });

  app.get('/api/overview', (_req, res) => {
    const now = today();
    const summarize = (date: string) => {
      const rows = dueRows(db, date);
      const byZone: Record<string, number> = {};
      for (const row of rows) {
        const zone = row.zone || '?';
        byZone[zone] = (byZone[zone] ?? 0) + 1;
      }
      return {
        date,
        count: rows.length,
        revenue: rows.reduce((sum, row) => sum + row.revenue, 0),
        collect: rows.reduce((sum, row) => sum + collectAmount(row.collect), 0),
        byZone
      };
    };
    const pendingTotal = scalar(PENDING_TOTAL_SQL);
    const reviewCount = scalar(`
      SELECT COUNT(*) AS n FROM group_update_log WHERE escalated = 1 AND resolved_at IS NULL
    `);
    const staged = scalar(`SELECT COUNT(*) AS n FROM group_messages WHERE processed_at IS NULL`);
    const customerCount = scalar(`SELECT COUNT(*) AS n FROM customers`);
    const activeSubs = scalar(`SELECT COUNT(*) AS n FROM subscriptions WHERE status = 'ACTIVE'`);
    res.json({
      today: summarize(now),
      tomorrow: summarize(addDays(now, 1)),
      pendingCollections: pendingTotal,
      renewalsDue: renewalsDue(db, now).length,
      reviewCount,
      stagedUpdates: staged,
      customerCount,
      activeSubscriptions: activeSubs,
      qaMode: options.qaMode ?? 'Local read-only tools',
      inputMode,
      whatsappRequired,
      manualUpdatesEnabled: Boolean(options.manualUpdates),
      health: buildHealth()
    });
  });

  app.get('/api/deliveries', (req, res) => {
    const date = requestedDate(req, today());
    if (!date) return sendError(res, 400, 'Use a real date in YYYY-MM-DD format.');
    const rows = dueRows(db, date);
    res.json({
      date,
      deliveries: rows.map(row => ({
        id: row.id,
        name: row.name,
        zone: row.zone,
        timeSlot: row.timeSlot,
        package: row.packageName,
        revenue: row.revenue,
        collect: collectAmount(row.collect)
      }))
    });
  });

  app.get('/api/collections', (_req, res) => {
    const rows = db.prepare(`
      SELECT c.id, c.name, c.zone, c.phones, SUM(cy.collect) AS owed
      FROM cycles cy
      JOIN subscriptions s ON cy.subscription_id = s.id
      JOIN customers c ON s.customer_id = c.id
      WHERE cy.payment_status = 'PENDING' AND cy.collect > 0 AND s.status = 'ACTIVE'
      GROUP BY c.id ORDER BY owed DESC LIMIT 25
    `).all() as Array<{ id: string; name: string; zone: string; phones: string; owed: number }>;
    // The list is the top 25; the total covers every debtor.
    res.json({ total: scalar(PENDING_TOTAL_SQL), debtors: rows.map(row => ({ ...row, phones: primaryPhone(row.phones) })) });
  });

  app.get('/api/renewals', (_req, res) => {
    res.json({ renewals: renewalsDue(db, today()) });
  });

  app.get('/api/review', (_req, res) => {
    const items = db.prepare(`
      SELECT l.id, l.message_id, m.message_text, m.participant, m.received_at,
             l.classification, l.action_taken, l.escalation_reason, l.created_at
      FROM group_update_log l JOIN group_messages m ON m.id = l.message_id
      WHERE l.escalated = 1 AND l.resolved_at IS NULL
      ORDER BY l.id DESC LIMIT 100
    `).all() as Array<{
      id: number; message_id: number; message_text: string; participant: string;
      received_at: string; classification: string; action_taken: string;
      escalation_reason: string; created_at: string;
    }>;
    res.json({
      items: items.map(item => ({
        ...item,
        suggestedAction: suggestedAction(item.classification, item.escalation_reason || item.action_taken)
      }))
    });
  });

  app.post('/api/review/:id/resolve', (req, res) => {
    const id = parseInt(req.params.id, 10);
    if (!Number.isFinite(id)) return sendError(res, 400, 'invalid id');
    const result = db.prepare(`
      UPDATE group_update_log SET resolved_at = ? WHERE id = ? AND escalated = 1 AND resolved_at IS NULL
    `).run(new Date().toISOString(), id);
    res.json({ resolved: result.changes === 1 });
  });

  app.post('/api/chat', async (req, res) => {
    const question = typeof req.body?.question === 'string' ? req.body.question.trim() : '';
    if (!question) return sendError(res, 400, 'question is required');
    try {
      if (options.answerDetailed) {
        res.json(await options.answerDetailed(question, today()));
        return;
      }
      res.json({ answer: await answer(question, today()), mode: 'unknown' });
    } catch (error) {
      logger.error({ error, question }, 'Dashboard chat failed');
      sendError(res, 500, 'Answering failed — check the logs.');
    }
  });

  app.get('/api/sheet', (req, res) => {
    const date = requestedDate(req, addDays(today(), 1));
    if (!date) return sendError(res, 400, 'Use a real date in YYYY-MM-DD format.');
    const fileName = `del-sheet-${date}.xlsx`;
    try {
      const outPath = path.resolve(delSheetDir, fileName);
      writeDelSheetDetailed(db, date, outPath);
      res.download(outPath, fileName);
    } catch (error) {
      logger.error({ error, date }, 'Dashboard sheet generation failed');
      sendError(res, 500, 'Sheet generation failed — check the logs or close the open Excel file.');
    }
  });

  const server = http.createServer(app);
  server.on('error', (error: NodeJS.ErrnoException) => {
    if (error.code === 'EADDRINUSE') {
      logger.error({ port: options.port }, `Dashboard port ${options.port} is already in use — close the other process and restart`);
      console.error(`\nPort ${options.port} is busy. Close the other Bring My Flowers window and try again.\n`);
      process.exit(1);
    }
    logger.error({ error }, 'Dashboard server error');
  });
  const bindHost = mobileAccessEnabled ? '0.0.0.0' : '127.0.0.1';
  server.listen(options.port, bindHost, () => {
    logger.info({ port: options.port }, `Owner dashboard at http://localhost:${options.port}`);
    if (!mobileAccessEnabled) return;
    const lanIps = Object.entries(os.networkInterfaces())
      .filter(([name]) => !VIRTUAL_INTERFACE.test(name))
      .flatMap(([, addrs]) => addrs ?? [])
      .filter(i => i.family === 'IPv4' && !i.internal)
      .map(i => i.address);
    for (const ip of lanIps) {
      const url = `http://${ip}:${options.port}`;
      logger.info({ url }, 'Reachable on your phone (same WiFi)');
      console.log(`On your phone (same WiFi): ${url}`);
    }
    if (lanIps.length === 0) {
      logger.warn('CONSOLE_PASSWORD is set but no LAN IPv4 address was found — phone access may not work');
    }
  });
  return server;
}
