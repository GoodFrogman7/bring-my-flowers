import Razorpay from 'razorpay';
import crypto from 'crypto';
import logger from '../utils/logger';

export class RazorpayClient {
  private razorpay: Razorpay;
  private webhookSecret: string;

  constructor(keyId: string, keySecret: string, webhookSecret?: string) {
    this.razorpay = new Razorpay({
      key_id: keyId,
      key_secret: keySecret,
    });
    // Razorpay signs webhooks with the webhook secret from the dashboard, not the API key secret.
    this.webhookSecret = webhookSecret || '';
    if (!this.webhookSecret) {
      logger.error('RAZORPAY_WEBHOOK_SECRET not set: all payment webhooks will be rejected until it is configured (Razorpay dashboard > Webhooks)');
    }
    logger.info('Razorpay client initialized');
  }

  async createPaymentLink(params: {
    amount: number;
    orderId: string;
    customerName: string;
    customerPhone: string;
    description: string;
  }): Promise<{short_url: string; id: string}> {
    try {
      const paymentLink = await this.razorpay.paymentLink.create({
        amount: Math.round(params.amount * 100),
        currency: 'INR',
        description: params.description,
        customer: {
          name: params.customerName,
          contact: params.customerPhone,
        },
        notify: {
          sms: true,
          whatsapp: true,
        },
        reminder_enable: true,
        // Unpaid links expire after 24h; the webhook then returns the
        // reserved stock and cancels the order.
        expire_by: Math.floor(Date.now() / 1000) + 24 * 60 * 60,
        notes: {
          order_id: params.orderId,
        },
        callback_url: process.env.PAYMENT_CALLBACK_URL || '',
        callback_method: 'get',
      });

      logger.info({
        order_id: params.orderId,
        payment_link_id: paymentLink.id,
        short_url: paymentLink.short_url
      }, 'Payment link created');

      return {
        short_url: paymentLink.short_url,
        id: paymentLink.id
      };
    } catch (error) {
      logger.error({ error, params }, 'Failed to create payment link');
      throw error;
    }
  }

  verifyWebhookSignature(payload: string | Buffer, signature: string): boolean {
    if (!this.webhookSecret || !signature) return false;

    try {
      const expected = Buffer.from(
        crypto.createHmac('sha256', this.webhookSecret).update(payload).digest('hex')
      );
      const received = Buffer.from(signature);
      return expected.length === received.length && crypto.timingSafeEqual(expected, received);
    } catch (error) {
      logger.error({ error }, 'Failed to verify webhook signature');
      return false;
    }
  }
}
