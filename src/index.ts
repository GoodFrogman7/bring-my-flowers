import { google } from 'googleapis';
import { WhatsAppBot } from './bot/whatsapp';
import { DashboardMessageSender } from './bot/dashboardSender';
import { TwilioWhatsAppBot } from './bot/twilioWhatsApp';
import { CloudApiWhatsAppBot } from './bot/cloudApiWhatsApp';
import { MessageSender } from './bot/messageSender';
import { GROUP_POSTING_PAUSED } from './bot/groupSilence';
import { OllamaClient } from './llm/ollama';
import { ExcelManager } from './data/excelManager';
import { GoogleSheetsManager } from './data/googleSheetsManager';
import { DataStore } from './data/dataStore';
import { DeliveryNotifier } from './notifications/deliveryNotifier';
import { MessageHandler } from './handlers/messageHandler';
import { OwnerCommandHandler } from './handlers/ownerCommands';
import { DirectOrderFulfillment, PaymentLinkFulfillment, OrderFulfillment } from './handlers/orderFulfillment';
import { DailySummaryGenerator } from './summary/dailySummary';
import { DailyOpsScheduler } from './scheduler/dailyOps';
import { RazorpayClient } from './payment/razorpayClient';
import { VoiceTranscriber } from './voice/transcriber';
import { CalendarManager } from './calendar/calendarManager';
import { InventoryMonitor } from './inventory/inventoryMonitor';
import { createServer, VoiceComponents, PaymentComponents } from './server';
import { openDb } from './business/db';
import { BusinessMessageHandler } from './business/businessHandler';
import { GroupAssistant } from './business/groupAssistant';
import { insertGroupMessage } from './business/groupUpdates';
import { GroupUpdatesScheduler, ownerSheetDmEnabled } from './scheduler/groupUpdates';
import { createCloudProvider } from './llm/provider';
import { startDashboard } from './dashboard/dashboard';
import { acquireBusinessLock } from './utils/instanceLock';
import { loadConfig, ensureDirectories, envFlag } from './utils/config';
import logger from './utils/logger';

/**
 * Single entry point for every deployment mode:
 *
 *   baileys   — WhatsApp Web (QR login), Excel storage, orders confirmed
 *               directly with no payment step. No webhook server.
 *   twilio    — Twilio WhatsApp API + webhook server, Excel storage, direct
 *               order confirmation.
 *   cloud     — WhatsApp Business Cloud API + webhook server, Excel storage,
 *               direct order confirmation.
 *   enhanced  — Twilio + Google Sheets + Razorpay payment links + voice-call
 *               ordering + Google Calendar + inventory monitoring.
 *   business  — the real subscription operation on SQLite (see startBusinessMode).
 *
 * Every legacy mode gets the owner command channel, recurring-order
 * materialization, and morning delivery reminders.
 *
 * Mode is chosen by CLI argument (`node dist/index.js enhanced`) or the
 * BOT_MODE environment variable; default is baileys.
 */
export type BotMode = 'baileys' | 'twilio' | 'cloud' | 'enhanced' | 'business';

const MODES: BotMode[] = ['baileys', 'twilio', 'cloud', 'enhanced', 'business'];
const DATA_DIR = './data';
/** dashboard and manual are synonyms for the paste-into-console intake. */
const BUSINESS_TRANSPORTS = ['dashboard', 'manual', 'baileys', 'twilio', 'cloud'];

function resolveMode(): BotMode {
  const raw = (process.argv[2]?.replace(/^--mode=/, '') || process.env.BOT_MODE || 'baileys').toLowerCase();
  if (!MODES.includes(raw as BotMode)) {
    console.error(`Unknown mode "${raw}". Use one of: ${MODES.join(', ')}\n`);
    console.error('  baileys   — WhatsApp Web (QR code), Excel storage, no payment step');
    console.error('  twilio    — Twilio WhatsApp API, Excel storage, no payment step');
    console.error('  cloud     — WhatsApp Business Cloud API, Excel storage, no payment step');
    console.error('  enhanced  — Twilio + Google Sheets + Razorpay + voice + calendar');
    console.error('  business  — the real subscription operation (SQLite datastore,');
    console.error('              instruction intake, payment runs; docs/BUSINESS.md)\n');
    console.error('Examples: npm start                (baileys)');
    console.error('          npm run start:business   (node dist/index.js business)');
    process.exit(1);
  }
  return raw as BotMode;
}

/** Exit with a clear message listing every missing environment variable. */
function requireEnv(mode: BotMode, names: string[]): string[] {
  const missing = names.filter(name => !process.env[name]);
  if (missing.length > 0) {
    logger.error({ mode, missing }, 'Missing required environment variables');
    console.error(`\nMode "${mode}" requires these variables in .env:\n`);
    for (const name of missing) console.error(`   ${name}`);
    console.error('\nSee .env.example for details.\n');
    process.exit(1);
  }
  return names.map(name => process.env[name]!);
}

function webhookPort(): number {
  return parseInt(process.env.WEBHOOK_PORT || '3000');
}

/**
 * Starts the Baileys socket and waits for the QR scan or session restore.
 * Exits the process if it is not connected within `timeoutSeconds`.
 */
async function connectWhatsApp(bot: WhatsAppBot, timeoutSeconds: number): Promise<void> {
  await bot.start();
  let waited = 0;
  while (!bot.isConnected() && waited < timeoutSeconds) {
    await new Promise(resolve => setTimeout(resolve, 1000));
    waited++;
  }
  if (!bot.isConnected()) {
    logger.error(`WhatsApp failed to connect within ${timeoutSeconds} seconds`);
    process.exit(1);
  }
}

/**
 * The business mode runs the real subscription operation: the customer-care
 * WhatsApp number (Baileys QR by default; Twilio or Cloud API via
 * BUSINESS_TRANSPORT=twilio or BUSINESS_TRANSPORT=cloud) wired to the SQLite
 * datastore — instruction intake for customers, ops commands for staff. The
 * generic bot's Excel/Sheets stack stays untouched.
 */
async function startBusinessMode(config: ReturnType<typeof loadConfig>, ollamaClient?: OllamaClient): Promise<void> {
  const releaseLock = acquireBusinessLock(DATA_DIR);
  const dbPath = process.env.BUSINESS_DB || `${DATA_DIR}/business.db`;
  const db = openDb(dbPath);

  const counts = db.prepare(`
    SELECT (SELECT COUNT(*) FROM customers) AS customers,
           (SELECT COUNT(*) FROM subscriptions WHERE status = 'ACTIVE') AS active`).get() as { customers: number; active: number };
  const transport = (process.env.BUSINESS_TRANSPORT || 'dashboard').toLowerCase();
  if (!BUSINESS_TRANSPORTS.includes(transport)) {
    logger.error({ transport }, `Unknown BUSINESS_TRANSPORT. Use one of: ${BUSINESS_TRANSPORTS.join(', ')}`);
    process.exit(1);
  }
  const dashboardMode = transport === 'dashboard' || transport === 'manual';
  if (!dashboardMode && counts.customers === 0) {
    logger.error(`Business DB is empty (${dbPath}). Run: npm run import:master <Master.xlsx>`);
    process.exit(1);
  }
  logger.info({ dbPath, ...counts }, 'Business datastore ready');

  const updatesGroupJid = (process.env.UPDATES_GROUP_JID || '').trim() || undefined;
  const dashboardPort = parseInt(process.env.DASHBOARD_PORT || '8787');

  // Personal sheet DMs stay off unless OWNER_SHEET_DM is set.
  const sheetDmOn = ownerSheetDmEnabled();
  const ownerDm = sheetDmOn ? config.whatsapp.owners : [];

  // Read-only: the cloud LLM powers answers in the group and dashboard, never parsing or mutations.
  const cloudProvider = createCloudProvider();
  if (cloudProvider) {
    logger.info({ provider: cloudProvider.name }, 'Cloud LLM enabled for owner Q&A (read-only tools)');
  }

  const buildHandler = (sender: MessageSender) => new BusinessMessageHandler({
    db,
    sender,
    ollama: ollamaClient,
    staff: config.whatsapp.owners
  });

  // The nightly run: staged staff updates, renewals, tomorrow's sheet, and an
  // optional post to the Updates group.
  const startGroupScheduler = (sender?: MessageSender, groupJid?: string): GroupUpdatesScheduler => {
    const scheduler = new GroupUpdatesScheduler({
      db,
      sender,
      groupJid,
      ollama: ollamaClient,
      delSheetDir: DATA_DIR,
      processTime: process.env.UPDATES_PROCESS_TIME,
      ownerDm
    });
    scheduler.start();
    return scheduler;
  };

  let bot: MessageSender & { disconnect(): Promise<void> };
  let baileysBot: WhatsAppBot | null = null;
  let server: ReturnType<typeof createServer> | null = null;
  let groupScheduler: GroupUpdatesScheduler | undefined;

  if (dashboardMode) {
    bot = new DashboardMessageSender();
    logger.info('Dashboard-first mode: WhatsApp is optional and will not start');
  } else if (transport === 'cloud') {
    const [phoneNumberId, accessToken, verifyToken, appSecret] = requireEnv('business', [
      'WHATSAPP_CLOUD_PHONE_NUMBER_ID',
      'WHATSAPP_CLOUD_ACCESS_TOKEN',
      'WHATSAPP_CLOUD_VERIFY_TOKEN',
      'WHATSAPP_CLOUD_APP_SECRET'
    ]);
    const cloudBot = new CloudApiWhatsAppBot(phoneNumberId, accessToken, process.env.WHATSAPP_CLOUD_API_VERSION);
    await cloudBot.start();
    bot = cloudBot;
    server = createServer({
      messageHandler: buildHandler(cloudBot),
      cloudApi: { verifyToken, appSecret }
    }, webhookPort());
  } else if (transport === 'twilio') {
    const [sid, token, from] = requireEnv('business', ['TWILIO_ACCOUNT_SID', 'TWILIO_AUTH_TOKEN', 'TWILIO_WHATSAPP_NUMBER']);
    const twilioBot = new TwilioWhatsAppBot(sid, token, from);
    await twilioBot.start();
    bot = twilioBot;
    server = createServer({ messageHandler: buildHandler(twilioBot), twilioAuthToken: token }, webhookPort());
  } else {
    const linkedBot = new WhatsAppBot(
      config.whatsapp.sessionPath,
      config.whatsapp.reconnectDelay,
      config.whatsapp.maxReconnectAttempts,
      updatesGroupJid
    );
    bot = linkedBot;
    baileysBot = linkedBot;

    // This linked account also carries personal chats. Business mode must never
    // inspect, reply to, or forward a 1:1 message; the Updates group is the only
    // inbound channel. Changing this requires a code change.
    logger.info('Direct chats ignored: the Updates group is the only input');

    if (updatesGroupJid) {
      // Questions are answered live, "send sheet" is served on demand, and
      // everything else is staged for the nightly run (see groupAssistant.ts).
      const groupAssistant = new GroupAssistant({
        db,
        sender: linkedBot,
        groupJid: updatesGroupJid,
        ollama: ollamaClient,
        provider: cloudProvider ?? undefined,
        delSheetDir: DATA_DIR
      });
      linkedBot.onGroupMessage((participant, message, metadata) =>
        groupAssistant.handle(participant, message, metadata)
      );
      groupScheduler = startGroupScheduler(linkedBot, updatesGroupJid);
      logger.info({ updatesGroupJid }, 'Updates group ingestion active');
    } else {
      logger.error('UPDATES_GROUP_JID is not set: the bot will not watch the staff Updates group');
      console.error('\nSet UPDATES_GROUP_JID in .env (the ...@g.us JID). The dashboard will show a red banner until this is fixed.\n');
    }
  }

  // The operations engine runs without a messaging transport, so auto-renewal,
  // review escalation and sheet generation stay alive in dashboard-first mode.
  // Group I/O is only wired on the Baileys adapter.
  if (!groupScheduler) {
    const onBaileys = !dashboardMode && transport === 'baileys';
    groupScheduler = startGroupScheduler(onBaileys ? bot : undefined, onBaileys ? updatesGroupJid : undefined);
  }

  // Local owner dashboard (127.0.0.1 only). DASHBOARD_PORT=0 disables it. It
  // starts before the WhatsApp connect wait so the /link QR is reachable while
  // the phone is still pairing.
  let dashboardServer: ReturnType<typeof startDashboard> | null = null;
  if (dashboardPort > 0) {
    // answer() never touches the sender, so a throwaway assistant serves the chat box on any transport.
    const qa = new GroupAssistant({
      db,
      sender: bot,
      groupJid: 'dashboard-local',
      ollama: ollamaClient,
      provider: cloudProvider ?? undefined
    });
    dashboardServer = startDashboard({
      db,
      answer: (question, today) => qa.answer(question, today),
      answerDetailed: (question, today) => qa.answerDetailed(question, today),
      port: dashboardPort,
      delSheetDir: DATA_DIR,
      sessionPath: config.whatsapp.sessionPath,
      updatesGroupJid: transport === 'baileys' ? updatesGroupJid || null : null,
      getWhatsAppHealth: () => baileysBot?.getHealth() ?? null,
      inputMode: dashboardMode ? 'dashboard' : 'whatsapp',
      manualUpdates: {
        stage: text => insertGroupMessage(db, 'dashboard', text, new Date().toISOString()),
        apply: () => groupScheduler!.runOnce()
      },
      qaMode: cloudProvider
        ? `Cloud AI (${cloudProvider.name}) with read-only tools`
        : ollamaClient
          ? 'Local read-only tools + optional Ollama fallback'
          : 'Local read-only tools (no Ollama required)'
    });
  }

  if (transport === 'baileys' && baileysBot) {
    logger.info('Starting WhatsApp (scan the QR with the customer-care phone)...');
    // First-time pairing needs a human to fetch the QR and scan, so allow 5 minutes
    // by default. CONNECT_TIMEOUT_SECONDS overrides it for a slow first-time setup.
    await connectWhatsApp(baileysBot, parseInt(process.env.CONNECT_TIMEOUT_SECONDS || '300'));
  }

  const nightlyDm = sheetDmOn
    ? ` + owner DM (${config.whatsapp.owners.join(', ') || 'none'})`
    : ' (personal DMs OFF)';
  const qaDescription = cloudProvider
    ? `cloud (${cloudProvider.name}) with read-only tools`
    : ollamaClient
      ? 'local read-only tools + optional Ollama fallback'
      : 'local read-only tools + deterministic fallback';

  logger.info('Business mode operational');
  console.log([
    '',
    'Mode: business (the real subscription operation)',
    `Datastore: ${dbPath} — ${counts.customers} customers, ${counts.active} active subscriptions`,
    `Transport: ${dashboardMode ? 'dashboard (WhatsApp optional)' : transport}`,
    `Nightly sheet: dashboard${transport === 'baileys' && updatesGroupJid && !GROUP_POSTING_PAUSED ? ' + Updates group' : ''}${nightlyDm}`,
    dashboardMode
      ? 'Updates: paste on dashboard, apply explicitly, then download the sheet'
      : GROUP_POSTING_PAUSED
        ? 'Group bot: silent listener, stores every message and posts nothing (GROUP_POSTING_PAUSED)'
        : 'Group bot: answers only when called (Bot, / Flower Bot, / BMF,)',
    `Owner Q&A: ${qaDescription}`,
    `Dashboard: ${dashboardServer ? `http://localhost:${dashboardPort}` : 'disabled (DASHBOARD_PORT=0)'}`,
    ''
  ].join('\n'));

  const shutdown = async () => {
    logger.info('Shutting down gracefully...');
    groupScheduler?.stop();
    await bot.disconnect();
    server?.close();
    dashboardServer?.close();
    db.close();
    releaseLock();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
  process.stdin.resume();
}

async function main() {
  const mode = resolveMode();

  try {
    logger.info({ mode }, 'Starting Bring My Flowers chatbot');

    const config = loadConfig();
    ensureDirectories(config);

    // Business mode needs no local model. Ollama stays out of the process unless a
    // legacy mode or BUSINESS_USE_OLLAMA=1 asks for it, so startup does not depend
    // on a second service.
    const useOllama = mode !== 'business' || envFlag(process.env.BUSINESS_USE_OLLAMA);
    const ollamaClient = useOllama
      ? new OllamaClient(config.ollama.endpoint, config.ollama.model, config.ollama.timeout)
      : undefined;

    if (ollamaClient) {
      logger.info({ endpoint: config.ollama.endpoint, model: config.ollama.model }, 'Initializing Ollama client');
      if (await ollamaClient.checkHealth()) {
        logger.info('Ollama is healthy');
        // Fire-and-forget: load the model now, while RAM is most likely free
        // (see OLLAMA_KEEP_ALIVE in .env), without delaying startup.
        void ollamaClient.warmUp();
      } else {
        logger.warn(`Ollama not responding - will use deterministic fallbacks. Run: ollama pull ${config.ollama.model}`);
      }
    } else {
      logger.info('Business mode: Ollama disabled; deterministic rules and read-only tools are active');
    }

    if (mode === 'business') {
      await startBusinessMode(config, ollamaClient);
      return;
    }

    // Mode-specific transport, storage and extras.
    let dataStore!: DataStore;
    let whatsappBot!: MessageSender & { disconnect(): Promise<void> };
    let razorpayClient: RazorpayClient | null = null;
    let baileysBot: WhatsAppBot | null = null;
    let twilioAuthToken: string | undefined;
    let cloudApi: { verifyToken: string; appSecret: string } | undefined;
    let voiceComponents: VoiceComponents | undefined;
    let paymentComponents: PaymentComponents | undefined;
    let inventoryMonitor: InventoryMonitor | null = null;

    const buildExcelStore = () => {
      logger.info({ filePath: config.excel.filePath }, 'Initializing Excel manager');
      const excelManager = new ExcelManager(
        config.excel.filePath,
        config.excel.backupPath,
        config.excel.backupBeforeWrite
      );
      logger.info('Excel manager initialized');
      return excelManager;
    };

    if (mode === 'baileys') {
      dataStore = buildExcelStore();
      baileysBot = new WhatsAppBot(
        config.whatsapp.sessionPath,
        config.whatsapp.reconnectDelay,
        config.whatsapp.maxReconnectAttempts
      );
      whatsappBot = baileysBot;
    } else if (mode === 'cloud') {
      const [phoneNumberId, accessToken, verifyToken, appSecret] = requireEnv(mode, [
        'WHATSAPP_CLOUD_PHONE_NUMBER_ID',
        'WHATSAPP_CLOUD_ACCESS_TOKEN',
        'WHATSAPP_CLOUD_VERIFY_TOKEN',
        'WHATSAPP_CLOUD_APP_SECRET'
      ]);
      const bot = new CloudApiWhatsAppBot(phoneNumberId, accessToken, process.env.WHATSAPP_CLOUD_API_VERSION);
      await bot.start();
      whatsappBot = bot;
      logger.info('WhatsApp Cloud API bot initialized');
      dataStore = buildExcelStore();
      cloudApi = { verifyToken, appSecret };
    } else {
      const [twilioAccountSid, authToken, twilioWhatsAppNumber] = requireEnv(mode, [
        'TWILIO_ACCOUNT_SID',
        'TWILIO_AUTH_TOKEN',
        'TWILIO_WHATSAPP_NUMBER'
      ]);
      twilioAuthToken = authToken;

      logger.info('Initializing Twilio WhatsApp bot');
      const bot = new TwilioWhatsAppBot(twilioAccountSid, authToken, twilioWhatsAppNumber);
      await bot.start();
      whatsappBot = bot;
      logger.info('Twilio WhatsApp bot initialized');

      if (mode === 'twilio') {
        dataStore = buildExcelStore();
      } else {
        const [razorpayKeyId, razorpayKeySecret, googleSpreadsheetId] = requireEnv(mode, [
          'RAZORPAY_KEY_ID',
          'RAZORPAY_KEY_SECRET',
          'GOOGLE_SPREADSHEET_ID'
        ]);
        const razorpayWebhookSecret = process.env.RAZORPAY_WEBHOOK_SECRET;
        const googleCredentials = process.env.GOOGLE_CREDENTIALS_PATH || './google-credentials.json';

        const auth = new google.auth.GoogleAuth({
          keyFile: googleCredentials,
          scopes: [
            'https://www.googleapis.com/auth/spreadsheets',
            'https://www.googleapis.com/auth/calendar'
          ]
        });
        const authClient = await auth.getClient();

        logger.info('Initializing Google Sheets manager');
        const sheetsManager = new GoogleSheetsManager(googleCredentials, googleSpreadsheetId);
        await sheetsManager.initializeSheets();
        dataStore = sheetsManager;
        logger.info('Google Sheets manager initialized');

        logger.info('Initializing Razorpay client');
        razorpayClient = new RazorpayClient(razorpayKeyId, razorpayKeySecret, razorpayWebhookSecret);
        logger.info('Razorpay client initialized');

        const voiceTranscriber = new VoiceTranscriber('base');
        const calendarManager = new CalendarManager(authClient);
        logger.info('Voice transcriber and calendar manager initialized');

        voiceComponents = { transcriber: voiceTranscriber, dataStore };
        paymentComponents = { razorpayClient, dataStore, calendarManager, whatsappBot: bot };

        inventoryMonitor = new InventoryMonitor(sheetsManager, bot, config.whatsapp.owners, calendarManager);
      }
    }

    // Shared wiring for every legacy mode.
    const notifier = new DeliveryNotifier(whatsappBot);
    // Enhanced mode ends orders in a Razorpay payment link; the others confirm directly.
    const fulfillment: OrderFulfillment = razorpayClient
      ? new PaymentLinkFulfillment(dataStore, razorpayClient, notifier)
      : new DirectOrderFulfillment(dataStore, ollamaClient!, notifier);

    const summaryGenerator = new DailySummaryGenerator(
      ollamaClient!,
      dataStore,
      whatsappBot,
      config.whatsapp.owners,
      config.scheduler.summaryTime
    );

    const dailyOps = new DailyOpsScheduler({
      dataStore,
      fulfillment,
      notifier,
      owners: config.whatsapp.owners,
      ownerSender: whatsappBot,
      recurringTime: config.scheduler.recurringTime,
      reminderTime: config.scheduler.reminderTime
    });

    const ownerCommands = new OwnerCommandHandler({
      dataStore,
      notifier,
      sender: whatsappBot,
      owners: config.whatsapp.owners,
      summary: summaryGenerator,
      dailyOps
    });

    const messageHandler = new MessageHandler({
      ollamaClient: ollamaClient!,
      dataStore,
      notifier,
      fulfillment,
      ownerCommands,
      rateLimitPerMinute: config.messaging.rateLimitPerMinute,
      confirmationRequired: config.messaging.confirmationRequired
    });
    logger.info('Message handler initialized');

    // Transports.
    let server: ReturnType<typeof createServer> | null = null;

    if (baileysBot) {
      baileysBot.onMessage((from, message) => messageHandler.handleMessage(from, message));

      logger.info('Starting WhatsApp bot...');
      await connectWhatsApp(baileysBot, 60);
      logger.info('WhatsApp bot connected successfully');
    } else {
      server = createServer({
        messageHandler,
        twilioAuthToken,
        cloudApi,
        voice: voiceComponents,
        payment: paymentComponents
      }, webhookPort());
    }

    summaryGenerator.start();
    dailyOps.start();
    inventoryMonitor?.start();
    logger.info('Schedulers started');

    logger.info({ mode }, 'Bring My Flowers chatbot operational');
    const banner = [
      '',
      `Mode: ${mode}`,
      'WhatsApp: connected and listening for messages',
      `Daily summary: ${config.scheduler.summaryTime} | Recurring: ${config.scheduler.recurringTime} | Reminders: ${config.scheduler.reminderTime}`,
      `Owner commands: ${config.whatsapp.owners.length > 0 ? `enabled for ${config.whatsapp.owners.length} number(s), text "help"` : 'no OWNER_NUMBERS configured'}`
    ];
    if (mode === 'enhanced') {
      banner.push('Google Sheets, Calendar and Razorpay: connected', 'Languages: EN, AR, HI, UR');
    } else {
      banner.push(`Data storage: ${config.excel.filePath}`);
    }
    if (server) {
      banner.push(
        'Expose the webhook to the internet with ngrok:',
        `  ngrok http ${webhookPort()}`,
        '  Then set the ngrok URL in the Twilio console and WEBHOOK_BASE_URL in .env'
      );
    }
    console.log(['', ...banner, ''].join('\n'));

    const shutdown = async () => {
      logger.info('Shutting down gracefully...');
      summaryGenerator.stop();
      dailyOps.stop();
      inventoryMonitor?.stop();
      await whatsappBot.disconnect();
      server?.close();
      logger.info('Shutdown complete');
      process.exit(0);
    };

    process.on('SIGINT', shutdown);
    process.on('SIGTERM', shutdown);

    // Baileys mode has no server holding the event loop open.
    process.stdin.resume();

  } catch (error) {
    logger.error({ error }, 'Fatal error during startup');
    process.exit(1);
  }
}

process.on('unhandledRejection', (reason, promise) => {
  logger.error({ reason, promise }, 'Unhandled Rejection');
});

process.on('uncaughtException', (error) => {
  logger.error({ error }, 'Uncaught Exception');
  process.exit(1);
});

main();
