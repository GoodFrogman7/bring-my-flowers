import { reviewLink, serialPayments } from './payment/paymentReview';
import express from 'express';
import bodyParser from 'body-parser';
import crypto from 'crypto';
import logger from './utils/logger';
import { DataStore } from './data/dataStore';
import { MessageSender } from './bot/messageSender';
import { RazorpayClient } from './payment/razorpayClient';
import { VoiceTranscriber } from './voice/transcriber';
import { CalendarManager } from './calendar/calendarManager';
import { twilioSignatureValidator } from './utils/twilioSignature';
import { parseItems } from './utils/orderItems';

/** Voice-call ordering routes (enhanced mode). */
export interface VoiceComponents {
  transcriber: VoiceTranscriber;
  dataStore: DataStore;
}

/** Razorpay payment webhook (enhanced mode). */
export interface PaymentComponents {
  razorpayClient: RazorpayClient;
  dataStore: DataStore;
  calendarManager: CalendarManager;
  whatsappBot: MessageSender;
}

/** Anything that can process an inbound message (generic bot or business handler). */
export interface IncomingMessageHandler {
  handleMessage(from: string, message: string): Promise<void>;
}

export interface ServerComponents {
  messageHandler: IncomingMessageHandler;
  /** When set, Twilio webhook requests must carry a valid signature. */
  twilioAuthToken?: string;
  /** Cloud API webhook verification and payload-signing credentials. */
  cloudApi?: {
    verifyToken: string;
    appSecret: string;
  };
  voice?: VoiceComponents;
  payment?: PaymentComponents;
}

/** Set by bodyParser.json so signatures are checked over the exact bytes received. */
type RawBodyRequest = express.Request & { rawBody?: Buffer };

const VOICE_GREETINGS = {
  en: 'Welcome to Bring My Flowers. Please tell us your order after the beep.',
  ar: 'مرحبا بكم في برينغ ماي فلاورز. يرجى إخبارنا بطلبك بعد الصفارة.',
  hi: 'ब्रिंग माई फ्लावर्स में आपका स्वागत है। बीप के बाद अपना ऑर्डर बताएं।',
  ur: 'برنگ مائی فلاورز میں خوش آمدید۔ بیپ کے بعد اپنا آرڈر بتائیں۔'
};

/** Bare digits from a Twilio `From` value such as "tel:+919999999999". */
function callerNumber(from: string): string {
  return from.replace('tel:', '').replace('+', '');
}

function twiml(verbs: string): string {
  return `<?xml version="1.0" encoding="UTF-8"?>\n<Response>\n${verbs}\n</Response>`;
}

/**
 * Webhook server for API-based WhatsApp modes. Voice and payment routes are
 * mounted only when their components are supplied (enhanced mode).
 */
export function createServer(components: ServerComponents, port = 3000) {
  const app = express();

  // Behind ngrok/reverse proxies so req.protocol reflects the public URL.
  app.enable('trust proxy');

  app.use(bodyParser.urlencoded({ extended: false }));
  // Razorpay signs the exact bytes it sent, and re-serializing req.body does
  // not reproduce them, so the raw buffer is kept alongside the parsed body.
  app.use(bodyParser.json({
    verify: (req, _res, buf) => {
      (req as RawBodyRequest).rawBody = buf;
    }
  }));

  const { messageHandler, twilioAuthToken, cloudApi, voice, payment } = components;

  if (!twilioAuthToken) {
    logger.warn('No Twilio auth token supplied — webhook signature validation is OFF');
  }
  const validateTwilio: express.RequestHandler = twilioAuthToken
    ? twilioSignatureValidator(twilioAuthToken)
    : (_req, _res, next) => next();

  // All text goes through intent classification in MessageHandler; there is no
  // keyword pre-routing in front of it.
  app.post('/webhook/whatsapp', validateTwilio, async (req, res) => {
    try {
      const from = req.body.From || '';
      const body = req.body.Body || '';

      logger.info({ from, body }, 'Received WhatsApp message via webhook');

      await messageHandler.handleMessage(from.replace('whatsapp:', ''), body);

      res.status(200).send('OK');
    } catch (error) {
      logger.error({ error }, 'Error processing WhatsApp webhook');
      res.status(500).send('Error');
    }
  });

  if (cloudApi) {
    const validateCloudSignature: express.RequestHandler = (req, res, next) => {
      const signature = req.header('x-hub-signature-256');
      const rawBody = (req as RawBodyRequest).rawBody;
      if (!signature?.startsWith('sha256=') || !rawBody) {
        logger.warn('Cloud API webhook missing signature or raw body');
        return res.status(403).send('Invalid signature');
      }

      const expected = `sha256=${crypto.createHmac('sha256', cloudApi.appSecret).update(rawBody).digest('hex')}`;
      const signatureBuffer = Buffer.from(signature);
      const expectedBuffer = Buffer.from(expected);
      if (
        signatureBuffer.length !== expectedBuffer.length ||
        !crypto.timingSafeEqual(signatureBuffer, expectedBuffer)
      ) {
        logger.warn('Cloud API webhook signature validation failed');
        return res.status(403).send('Invalid signature');
      }
      next();
    };

    // Meta calls this once while registering the callback URL.
    app.get('/webhook/whatsapp/cloud', (req, res) => {
      const mode = req.query['hub.mode'];
      const token = req.query['hub.verify_token'];
      const challenge = req.query['hub.challenge'];
      if (mode === 'subscribe' && typeof token === 'string' && token === cloudApi.verifyToken && typeof challenge === 'string') {
        return res.status(200).send(challenge);
      }
      logger.warn({ mode }, 'Cloud API webhook verification rejected');
      return res.sendStatus(403);
    });

    app.post('/webhook/whatsapp/cloud', validateCloudSignature, async (req, res) => {
      try {
        const entries = Array.isArray(req.body?.entry) ? req.body.entry : [];
        for (const entry of entries) {
          const changes = Array.isArray(entry?.changes) ? entry.changes : [];
          for (const change of changes) {
            const messages = Array.isArray(change?.value?.messages) ? change.value.messages : [];
            for (const message of messages) {
              if (message?.type !== 'text' || typeof message.from !== 'string' || typeof message.text?.body !== 'string') {
                continue;
              }
              logger.info({ from: message.from }, 'Received WhatsApp message via Cloud API webhook');
              await messageHandler.handleMessage(message.from, message.text.body);
            }
          }
        }
        return res.status(200).send('OK');
      } catch (error) {
        logger.error({ error }, 'Error processing WhatsApp Cloud API webhook');
        return res.status(500).send('Error');
      }
    });
  }

  if (voice) {
    app.post('/webhook/voice', validateTwilio, async (req, res) => {
      try {
        logger.info({ body: req.body }, 'Received voice call');

        const phoneNumber = callerNumber(req.body.From || '');

        // Reuse the language of this caller's existing order; default to English.
        const previousOrders = await voice.dataStore.getAllOrders();
        const customerOrder = previousOrders.find(o => o.customer_phone.includes(phoneNumber));
        const detectedLang = customerOrder?.language || 'en';

        const greeting = VOICE_GREETINGS[detectedLang as keyof typeof VOICE_GREETINGS] || VOICE_GREETINGS.en;
        const sayLanguage = detectedLang === 'ar' ? 'arb' : detectedLang === 'hi' ? 'hi-IN' : 'en-IN';
        const say = `<Say voice="Polly.Aditi" language="${sayLanguage}">${greeting}</Say>`;
        const record = '<Record maxLength="60" transcribe="false" action="/webhook/voice/recording" playBeep="true"/>';

        res.type('text/xml').send(twiml(`  ${say}\n  ${record}`));
      } catch (error) {
        logger.error({ error }, 'Error processing voice webhook');
        res.status(500).send('Error');
      }
    });

    app.post('/webhook/voice/recording', validateTwilio, async (req, res) => {
      try {
        const recordingUrl = req.body.RecordingUrl;
        const phoneNumber = callerNumber(req.body.From || '');

        logger.info({ recording_url: recordingUrl, from: phoneNumber }, 'Processing voice recording');

        const transcription = await voice.transcriber.transcribeFromUrl(recordingUrl);
        logger.info({ transcription }, 'Voice transcribed');

        // Classified like any text message.
        await messageHandler.handleMessage(phoneNumber, transcription.text);

        res.type('text/xml').send(twiml(
          '  <Say voice="Polly.Aditi">Thank you. We\'ll send you a confirmation via WhatsApp shortly.</Say>\n  <Hangup/>'
        ));
      } catch (error) {
        logger.error({ error }, 'Error processing voice recording');
        res.status(500).send('Error');
      }
    });
  }

  if (payment) {
    const serialize = serialPayments();

    app.post('/webhook/payment', async (req, res) => {
      try {
        const signature = req.headers['x-razorpay-signature'] as string;
        const rawBody = (req as RawBodyRequest).rawBody;

        const isValid = rawBody && payment.razorpayClient.verifyWebhookSignature(rawBody, signature);
        if (!isValid) {
          logger.error('Invalid Razorpay webhook signature');
          return res.status(400).send('Invalid signature');
        }

        await serialize(async () => {
          const decision = reviewLink(await payment.dataStore.getAllOrders(), req.body.event, req.body.payload);
          if (decision.action === 'review') {
            logger.warn({ reason: decision.reason }, 'Payment requires owner review');
            return;
          }
          if (decision.action === 'confirm') {
            const { order, receipt } = decision;
            const orderId = order.order_id;
            if (!await payment.dataStore.confirmOrderPayment(order, receipt)) {
              logger.warn({ orderId }, 'The pending order changed. Review before confirming.');
              return;
            }
            const confirmed = { ...order, status: 'CONFIRMED' as const, payment_status: 'PAID' as const, payment_id: receipt };
            await payment.calendarManager.createDeliveryEvent(confirmed, {
              scheduled_date: confirmed.date, delivery_boy: confirmed.delivery_boy
            });
            await payment.whatsappBot.sendMessage(
              order.customer_phone,
              `Payment received! Order ${orderId} confirmed. Delivery: ${order.date}. Total: ₹${order.amount}`
            );
          } else if (decision.action === 'cancel') {
            const { order, reason } = decision;
            await payment.dataStore.updateOrderStatus(order.order_id, 'CANCELED', 'Payment link ' + reason);
            for (const item of parseItems(order.items, order.quantity)) {
              await payment.dataStore.updateInventory(item.name, item.quantity);
            }
            await payment.whatsappBot.sendMessage(order.customer_phone,
              `The payment link for order ${order.order_id} was ${reason}. The order has been cancelled.`);
          }
        });

        res.status(200).send('OK');
      } catch (error) {
        logger.error({ error }, 'Error processing payment webhook');
        res.status(500).send('Error');
      }
    });
  }

  app.get('/health', (_req, res) => {
    res.json({
      status: 'ok',
      timestamp: new Date().toISOString(),
      features: {
        whatsapp: true,
        voice: Boolean(voice),
        payment: Boolean(payment)
      }
    });
  });

  const server = app.listen(port, () => {
    const actualPort = (server.address() as { port: number }).port;
    const base = `http://localhost:${actualPort}`;
    logger.info({ port: actualPort }, 'Webhook server started');
    console.log(`\nWebhook server running on ${base}`);
    console.log(`  WhatsApp: ${base}/webhook/whatsapp`);
    if (cloudApi) console.log(`  Cloud API: ${base}/webhook/whatsapp/cloud`);
    if (voice) console.log(`  Voice: ${base}/webhook/voice`);
    if (payment) console.log(`  Payment: ${base}/webhook/payment`);
    console.log('');
  });

  return server;
}
