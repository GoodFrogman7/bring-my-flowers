import { MessageSender } from '../bot/messageSender';
import logger from '../utils/logger';
import { Order, Delivery } from '../types';
import { responses, formatResponse, Language, LANGUAGES } from '../i18n/languageDetector';

function orderLanguage(order: Order): Language {
  return LANGUAGES.find(lang => lang === order.language) ?? 'en';
}

export class DeliveryNotifier {
  private bot: MessageSender;

  constructor(bot: MessageSender) {
    this.bot = bot;
  }

  async notifyCancellation(order: Order, delivery: Delivery): Promise<boolean> {
    const message = `🚫 Delivery Cancellation Alert

Order ID: ${order.order_id}
Customer: ${order.customer_name}
Phone: ${order.customer_phone}
Items: ${order.items} (${order.quantity} units)
Scheduled Date: ${order.date}

Status: CANCELED
Reason: ${order.notes || 'Customer requested cancellation'}

Please remove this delivery from your schedule.`;

    return this.sendLogged('cancellation', delivery.delivery_boy_phone, message, {
      order_id: order.order_id,
      delivery_boy: delivery.delivery_boy
    });
  }

  async notifyReschedule(order: Order, delivery: Delivery, newDate: string): Promise<boolean> {
    const message = `📅 Delivery Rescheduled

Order ID: ${order.order_id}
Customer: ${order.customer_name}
Phone: ${order.customer_phone}
Items: ${order.items} (${order.quantity} units)

Original Date: ${order.date}
New Date: ${newDate}

Please update your delivery schedule accordingly.`;

    return this.sendLogged('reschedule', delivery.delivery_boy_phone, message, {
      order_id: order.order_id,
      delivery_boy: delivery.delivery_boy,
      old_date: order.date,
      new_date: newDate
    });
  }

  /** Tells the customer their order is on the way, in their language. */
  async notifyOutForDelivery(order: Order): Promise<boolean> {
    return this.notifyCustomer(order, 'out_for_delivery');
  }

  /** Tells the customer their order was delivered, in their language. */
  async notifyDelivered(order: Order): Promise<boolean> {
    return this.notifyCustomer(order, 'delivered');
  }

  /** Morning "your delivery is today" reminder, in the customer's language. */
  async notifyDeliveryReminder(order: Order): Promise<boolean> {
    return this.notifyCustomer(order, 'delivery_reminder');
  }

  async sendCustomMessage(phone: string, message: string): Promise<boolean> {
    try {
      return await this.bot.sendMessage(phone, message);
    } catch (error) {
      logger.error({ error, phone }, 'Failed to send custom message');
      return false;
    }
  }

  async confirmToCustomer(customerPhone: string, action: string, details: string): Promise<boolean> {
    const message = `✅ Confirmation

Action: ${action}
${details}

Thank you for using our service! 🌸`;

    return this.sendLogged('confirmation', customerPhone, message, { action });
  }

  private notifyCustomer(
    order: Order,
    template: 'out_for_delivery' | 'delivered' | 'delivery_reminder'
  ): Promise<boolean> {
    const message = formatResponse(responses[template][orderLanguage(order)], { orderId: order.order_id });
    return this.sendCustomMessage(order.customer_phone, message);
  }

  // Sends and logs the outcome. Failures are logged and reported as false, never thrown.
  private async sendLogged(kind: string, phone: string, message: string, fields: Record<string, unknown> = {}): Promise<boolean> {
    const context = { kind, phone, ...fields };
    try {
      const success = await this.bot.sendMessage(phone, message);
      if (success) logger.info(context, 'Notification sent');
      return success;
    } catch (error) {
      logger.error({ error, ...context }, 'Failed to send notification');
      return false;
    }
  }
}
