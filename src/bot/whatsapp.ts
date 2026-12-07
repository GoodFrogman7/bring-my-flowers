import makeWASocket, {
  DisconnectReason,
  useMultiFileAuthState,
  fetchLatestBaileysVersion,
  WASocket,
  proto,
  Browsers,
  makeCacheableSignalKeyStore
} from '@whiskeysockets/baileys';
import * as QRCode from 'qrcode-terminal';
import * as fs from 'fs';
import * as path from 'path';
import logger from '../utils/logger';
import { Boom } from '@hapi/boom';
import { MessageSender, sendToEach } from './messageSender';
import { groupSendBlocked } from './groupSilence';

interface IncomingGroupMessageMetadata {
  externalMessageId?: string;
  replyToExternalId?: string;
  receivedAt: string;
}

/** Metadata only. Media URLs/keys and document bytes never enter business intake. */
export interface IncomingGroupDocument {
  groupJid: string;
  externalMessageId: string;
  participant: string;
  fromMe: boolean;
  receivedAt: string;
  timestampSource: 'message_timestamp' | 'capture_time_fallback';
  replyToExternalId: string;
  filename: string;
  mimetype: string;
  declaredSizeBytes: string;
  declaredSha256: string;
  caption: string;
}

function documentContent(message: proto.IMessage | null | undefined): proto.Message.IDocumentMessage | null {
  // Baileys wraps captioned/ephemeral documents. Bound traversal for malformed input.
  for (let depth = 0; message && depth < 8; depth++) {
    if (message.documentMessage) return message.documentMessage;
    message = message.documentWithCaptionMessage?.message ?? message.ephemeralMessage?.message
      ?? message.viewOnceMessage?.message ?? message.viewOnceMessageV2?.message
      ?? message.viewOnceMessageV2Extension?.message;
  }
  return null;
}

export interface WhatsAppHealth {
  connected: boolean;
  linked: boolean;
  /** E.164-ish display number for the linked business phone, if known. */
  phoneNumber: string | null;
  lastError: string | null;
  lastDisconnectStatus: number | null;
  reconnectAttempts: number;
  latestQr: string | null;
  updatesGroupJid: string | null;
}

/**
 * Longest a linked session may stay disconnected before the process exits.
 * Generous on purpose: a full reconnect cycle (10 attempts x 5s) fits several times over.
 */
const RECONNECT_WATCHDOG_MS = 3 * 60 * 1000;
/** Exit for a launcher restart if the socket never comes back after a drop. */
const DISCONNECT_EXIT_MS = 5 * 60 * 1000;

const DOCUMENT_MIMETYPES: Record<string, string> = {
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.pdf': 'application/pdf'
};

/** Baileys JID or id to display phone, e.g. "9197...:12@s.whatsapp.net" to "+9197...". */
function formatLinkedPhone(raw: string | undefined | null): string | null {
  if (!raw) return null;
  const digits = raw.split('@')[0].split(':')[0].replace(/\D/g, '');
  if (digits.length < 8) return null;
  return `+${digits}`;
}

function toJid(to: string): string {
  return to.includes('@') ? to : `${to.replace(/[^0-9]/g, '')}@s.whatsapp.net`;
}

export class WhatsAppBot implements MessageSender {
  private sock: WASocket | null = null;
  private readonly sessionPath: string;
  private readonly credsPath: string;
  private readonly reconnectDelay: number;
  private readonly maxReconnectAttempts: number;
  private reconnectAttempts = 0;
  private messageHandler: ((from: string, message: string) => Promise<void>) | null = null;
  private groupMessageHandler: ((
    participant: string,
    message: string,
    metadata: IncomingGroupMessageMetadata
  ) => Promise<void>) | null = null;
  private groupDocumentHandler: ((document: IncomingGroupDocument) => Promise<void>) | null = null;
  private connected = false;
  private readonly updatesGroupJid?: string;
  private pairingRequested = false;
  private reconnectWatchdog: NodeJS.Timeout | null = null;
  private disconnectExitTimer: NodeJS.Timeout | null = null;
  private lastError: string | null = null;
  private lastDisconnectStatus: number | null = null;
  private latestQr: string | null = null;
  private starting = false;

  constructor(
    sessionPath: string,
    reconnectDelay = 5000,
    maxReconnectAttempts = 10,
    updatesGroupJid?: string
  ) {
    this.sessionPath = sessionPath;
    this.credsPath = path.join(sessionPath, 'creds.json');
    this.reconnectDelay = reconnectDelay;
    this.maxReconnectAttempts = maxReconnectAttempts;
    this.updatesGroupJid = updatesGroupJid;
  }

  getHealth(): WhatsAppHealth {
    return {
      connected: this.connected,
      linked: fs.existsSync(this.credsPath),
      phoneNumber: this.resolveLinkedPhone(),
      lastError: this.lastError,
      lastDisconnectStatus: this.lastDisconnectStatus,
      reconnectAttempts: this.reconnectAttempts,
      latestQr: this.latestQr,
      updatesGroupJid: this.updatesGroupJid ?? null
    };
  }

  private resolveLinkedPhone(): string | null {
    const fromSocket = formatLinkedPhone(this.sock?.user?.id);
    if (fromSocket) return fromSocket;
    try {
      const creds = JSON.parse(fs.readFileSync(this.credsPath, 'utf8')) as { me?: { id?: string } };
      return formatLinkedPhone(creds.me?.id);
    } catch {
      return null;
    }
  }

  /** Tear down the previous socket before a reconnect so listeners do not stack. */
  private async destroySocket(): Promise<void> {
    if (!this.sock) return;
    try {
      this.sock.ev.removeAllListeners('connection.update');
      this.sock.ev.removeAllListeners('creds.update');
      this.sock.ev.removeAllListeners('messages.upsert');
      this.sock.end(undefined);
    } catch (error) {
      logger.warn({ error }, 'Error while tearing down WhatsApp socket');
    }
    this.sock = null;
  }

  /**
   * Baileys can swallow post-connect init-query failures without emitting a
   * connection close event. The socket then looks alive but cannot process
   * WhatsApp traffic. Exit so the Windows launcher can restart cleanly.
   */
  private wrapLoggerForFatalInitQueries(): typeof logger {
    return new Proxy(logger, {
      get(target, prop) {
        const value = Reflect.get(target, prop);
        if (typeof value !== 'function') return value;
        if (prop !== 'error') return value.bind(target);
        return (...args: any[]) => {
          const result = value.apply(target, args);
          if (args[args.length - 1] === "unexpected error in 'init queries'") {
            target.error('WhatsApp init-queries failed post-connect — restarting so the launcher can recover.');
            process.exit(1);
          }
          return result;
        };
      }
    }) as unknown as typeof logger;
  }

  private quarantineSession(reason: string): void {
    try {
      if (!fs.existsSync(this.sessionPath)) return;
      const stamp = new Date().toISOString().replace(/[:.]/g, '-');
      const dest = path.join(path.dirname(this.sessionPath), `sessions-quarantine-${stamp}`);
      fs.renameSync(this.sessionPath, dest);
      fs.mkdirSync(this.sessionPath, { recursive: true });
      logger.error({ dest, reason }, 'WhatsApp session quarantined — scan QR again on /link');
    } catch (error) {
      logger.error({ error, reason }, 'Failed to quarantine WhatsApp session');
    }
  }

  async start(): Promise<void> {
    if (this.starting) return;
    this.starting = true;
    try {
      await this.destroySocket();
      this.pairingRequested = false;
      fs.mkdirSync(this.sessionPath, { recursive: true });
      const { state, saveCreds } = await useMultiFileAuthState(this.sessionPath);

      const { version } = await fetchLatestBaileysVersion();
      logger.info({ version }, 'Using WhatsApp Web version');

      this.sock = makeWASocket({
        version,
        auth: {
          creds: state.creds,
          keys: makeCacheableSignalKeyStore(state.keys, logger)
        },
        printQRInTerminal: false,
        browser: Browsers.ubuntu('Chrome'),
        logger: this.wrapLoggerForFatalInitQueries() as any,
        getMessage: async () => ({ conversation: '' }),
        // Post-connect init queries (props, blocklist, privacy settings) hang for
        // ~60s on every connect because the server never answers the 'props' iq,
        // which trips the init-queries exit above in a loop. Only group relay is
        // needed, so skip them.
        fireInitQueries: false
      });

      this.sock.ev.on('connection.update', async (update) => {
        const { connection, lastDisconnect, qr } = update;

        if (qr) {
          this.latestQr = qr;
          logger.info('QR Code received. Scan with WhatsApp (also on http://localhost:8787/link):');
          QRCode.generate(qr, { small: true });
          await this.maybeRequestPairingCode();
        }

        if (connection === 'close') {
          this.connected = false;
          // A QR belongs to the socket that emitted it, so drop it once that socket closes.
          this.latestQr = null;
          const statusCode = (lastDisconnect?.error as Boom)?.output?.statusCode;
          this.lastDisconnectStatus = statusCode ?? null;
          this.lastError = (lastDisconnect?.error as Error)?.message ?? 'Connection closed';
          const loggedOut = statusCode === DisconnectReason.loggedOut;
          const replaced = statusCode === DisconnectReason.connectionReplaced;

          logger.warn({ shouldReconnect: !loggedOut, statusCode, error: lastDisconnect?.error, replaced }, 'Connection closed');

          if (loggedOut) {
            this.clearReconnectWatchdog();
            this.clearDisconnectExitTimer();
            this.quarantineSession('loggedOut');
            logger.error('Logged out from WhatsApp — exiting so the launcher restarts for a fresh QR.');
            process.exit(1);
          }

          if (replaced) {
            this.lastError = 'WhatsApp opened elsewhere (conflict). Close other linked sessions or wait for reconnect.';
          }

          // Watchdogs apply to linked sessions only. During initial pairing, Baileys
          // reopens sockets as QR references rotate, and those refreshes must not
          // count against the reconnect cap.
          const registered = state.creds.registered;
          if (registered) this.armDisconnectExitTimer();

          if (registered && this.reconnectAttempts >= this.maxReconnectAttempts) {
            logger.error('Max reconnect attempts reached — exiting so the launcher restarts a fresh process.');
            process.exit(1);
          }

          if (registered) this.reconnectAttempts++;
          logger.info({
            attempt: this.reconnectAttempts,
            maxAttempts: this.maxReconnectAttempts,
            delay: this.reconnectDelay
          }, 'Attempting to reconnect');
          if (registered) this.armReconnectWatchdog();

          setTimeout(() => {
            this.start().catch(error => {
              logger.error({ error }, 'Reconnect attempt threw — exiting so the launcher restarts a fresh process');
              process.exit(1);
            });
          }, this.reconnectDelay);
        }

        if (connection === 'open') {
          this.connected = true;
          this.reconnectAttempts = 0;
          this.latestQr = null;
          this.lastError = null;
          this.clearReconnectWatchdog();
          this.clearDisconnectExitTimer();
          logger.info('WhatsApp connection established successfully');
        }
      });

      this.sock.ev.on('creds.update', saveCreds);

      this.sock.ev.on('messages.upsert', async ({ messages }) => {
        for (const msg of messages) {
          await this.handleIncomingMessage(msg);
        }
      });
    } catch (error) {
      this.lastError = (error as Error).message;
      logger.error({ error }, 'Failed to start WhatsApp bot');
      throw error;
    } finally {
      this.starting = false;
    }
  }

  private armReconnectWatchdog(): void {
    if (this.reconnectWatchdog) return;
    this.reconnectWatchdog = setTimeout(() => {
      this.reconnectWatchdog = null;
      if (!this.connected) {
        logger.error({ windowMs: RECONNECT_WATCHDOG_MS }, 'Still disconnected after the reconnect window — exiting so the launcher restarts a fresh process');
        process.exit(1);
      }
    }, RECONNECT_WATCHDOG_MS);
  }

  private clearReconnectWatchdog(): void {
    if (this.reconnectWatchdog) {
      clearTimeout(this.reconnectWatchdog);
      this.reconnectWatchdog = null;
    }
  }

  private armDisconnectExitTimer(): void {
    if (this.disconnectExitTimer) return;
    this.disconnectExitTimer = setTimeout(() => {
      this.disconnectExitTimer = null;
      if (!this.connected) {
        logger.error({ windowMs: DISCONNECT_EXIT_MS }, 'Disconnected too long — exiting for launcher restart');
        process.exit(1);
      }
    }, DISCONNECT_EXIT_MS);
  }

  private clearDisconnectExitTimer(): void {
    if (this.disconnectExitTimer) {
      clearTimeout(this.disconnectExitTimer);
      this.disconnectExitTimer = null;
    }
  }

  private async maybeRequestPairingCode(): Promise<void> {
    const raw = process.env.PAIRING_NUMBER;
    if (!raw || this.pairingRequested || !this.sock || this.sock.authState.creds.registered) return;
    this.pairingRequested = true;
    const phone = raw.replace(/[^0-9]/g, '');
    try {
      const code = await this.sock.requestPairingCode(phone);
      const pretty = code.match(/.{1,4}/g)?.join('-') ?? code;
      logger.info({ pairingCode: pretty }, 'Pairing code issued — enter it on the phone');
      console.log(`\nPAIRING CODE for +${phone}: ${pretty}`);
      console.log('   WhatsApp → Settings → Linked Devices → Link a Device → "Link with phone number instead"\n');
    } catch (error) {
      logger.error({ error }, 'Failed to request pairing code — fall back to scanning the QR above');
      this.pairingRequested = false;
    }
  }

  private async handleIncomingMessage(msg: proto.IWebMessageInfo): Promise<void> {
    try {
      const jid = msg.key.remoteJid;
      if (jid?.endsWith('@g.us') && jid !== this.updatesGroupJid) {
        logger.info({ groupJid: jid }, 'Ignored message from non-whitelisted group');
        return;
      }

      if (jid === 'status@broadcast') return;

      if (this.updatesGroupJid && jid === this.updatesGroupJid) {
        const document = documentContent(msg.message);
        if (document) {
          // Keep own posted documents too: their message IDs identify bot plan versions.
          // No caption is handed to the text/action parser and nothing is downloaded.
          if (!this.groupDocumentHandler) return;
          const seconds = Number(msg.messageTimestamp?.toString() ?? '0');
          const sourceTime = new Date(seconds * 1000);
          const sourceTimestampValid = seconds > 0 && Number.isFinite(sourceTime.getTime());
          const length = document.fileLength?.toString() ?? '';
          await this.groupDocumentHandler({
            groupJid: jid,
            externalMessageId: msg.key.id ?? '',
            participant: msg.key.participant ?? msg.participant ?? '',
            fromMe: msg.key.fromMe === true,
            receivedAt: sourceTimestampValid ? sourceTime.toISOString() : new Date().toISOString(),
            timestampSource: sourceTimestampValid ? 'message_timestamp' : 'capture_time_fallback',
            replyToExternalId: document.contextInfo?.stanzaId ?? '',
            filename: document.fileName ?? document.title ?? '',
            mimetype: document.mimetype ?? '',
            declaredSizeBytes: /^\d+$/.test(length) ? length : '',
            declaredSha256: document.fileSha256?.length === 32 ? Buffer.from(document.fileSha256).toString('hex') : '',
            caption: document.caption ?? ''
          });
          return;
        }
      }

      if (msg.key.fromMe) return;

      const text = msg.message?.conversation || msg.message?.extendedTextMessage?.text || '';

      if (this.updatesGroupJid && jid === this.updatesGroupJid) {
        const participant = msg.key.participant;
        if (!participant || !text || !this.groupMessageHandler) return;
        const timestampSeconds = Number(msg.messageTimestamp?.toString() ?? '0');
        await this.groupMessageHandler(participant.split('@')[0], text, {
          externalMessageId: msg.key.id ?? undefined,
          replyToExternalId: msg.message?.extendedTextMessage?.contextInfo?.stanzaId ?? undefined,
          receivedAt: new Date(timestampSeconds > 0 ? timestampSeconds * 1000 : Date.now()).toISOString()
        });
        return;
      }

      if (!text || !this.messageHandler) return;

      const phoneNumber = (jid || '').split('@')[0];
      logger.info({ from: phoneNumber, message: text }, 'Message received');
      await this.messageHandler(phoneNumber, text);
    } catch (error) {
      logger.error({ error, messageId: msg.key.id, groupJid: msg.key.remoteJid }, 'Error handling incoming message');
    }
  }

  onMessage(handler: (from: string, message: string) => Promise<void>): void {
    this.messageHandler = handler;
  }

  onGroupMessage(handler: (
    participant: string,
    message: string,
    metadata: IncomingGroupMessageMetadata
  ) => Promise<void>): void {
    this.groupMessageHandler = handler;
  }

  onGroupDocument(handler: (document: IncomingGroupDocument) => Promise<void>): void {
    this.groupDocumentHandler = handler;
  }

  async sendMessage(to: string, message: string): Promise<boolean> {
    if (groupSendBlocked(toJid(to))) {
      logger.info({ to }, 'Group send blocked: group posting is paused');
      return false;
    }
    if (!this.sock || !this.connected) {
      logger.error({ to }, 'Cannot send message: Not connected');
      return false;
    }

    try {
      await this.sock.sendMessage(toJid(to), { text: message });
      logger.info({ to, message }, 'Message sent');
      return true;
    } catch (error) {
      logger.error({ error, to, message }, 'Failed to send message');
      return false;
    }
  }

  async sendDocument(to: string, filePath: string, caption?: string): Promise<boolean> {
    if (groupSendBlocked(toJid(to))) {
      logger.info({ to, filePath }, 'Group document send blocked: group posting is paused');
      return false;
    }
    if (!this.sock || !this.connected) {
      logger.error({ to, filePath }, 'Cannot send document: Not connected');
      return false;
    }

    try {
      await this.sock.sendMessage(toJid(to), {
        document: fs.readFileSync(filePath),
        fileName: path.basename(filePath),
        mimetype: DOCUMENT_MIMETYPES[path.extname(filePath).toLowerCase()] ?? 'application/octet-stream',
        caption
      });
      logger.info({ to, filePath }, 'Document sent');
      return true;
    } catch (error) {
      logger.error({ error, to, filePath }, 'Failed to send document');
      return false;
    }
  }

  async sendMessageToMultiple(recipients: string[], message: string): Promise<void> {
    await sendToEach(this, recipients, message);
  }

  isConnected(): boolean {
    return this.connected;
  }

  /**
   * Close the socket but keep the device linked. sock.logout() would unlink
   * it server-side, forcing a fresh QR scan after every restart.
   */
  async disconnect(): Promise<void> {
    this.clearReconnectWatchdog();
    this.clearDisconnectExitTimer();
    if (!this.sock) return;
    await this.destroySocket();
    this.connected = false;
    logger.info('WhatsApp bot disconnected');
  }
}
