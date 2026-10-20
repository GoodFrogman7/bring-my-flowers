import { google } from 'googleapis';
import logger from '../utils/logger';
import { BUSINESS_TZ } from '../business/dates';

function timeSlot(start: Date, end: Date) {
  return {
    start: { dateTime: start.toISOString(), timeZone: BUSINESS_TZ },
    end: { dateTime: end.toISOString(), timeZone: BUSINESS_TZ },
  };
}

export class CalendarManager {
  private calendar: any;
  private calendarId: string;

  constructor(auth: any, calendarId: string = 'primary') {
    this.calendar = google.calendar({ version: 'v3', auth });
    this.calendarId = calendarId;
    logger.info('Calendar manager initialized');
  }

  async createDeliveryEvent(order: any, delivery: { scheduled_date: string; delivery_boy?: string }): Promise<string> {
    try {
      const start = new Date(delivery.scheduled_date);
      const end = new Date(start);
      end.setHours(end.getHours() + 1);

      const response = await this.calendar.events.insert({
        calendarId: this.calendarId,
        resource: {
          summary: `🌸 Delivery: ${order.customer_name}`,
          description: `Order ID: ${order.order_id}\n\nItems: ${order.items}\nQuantity: ${order.quantity}\nAmount: ₹${order.total_amount}\n\nCustomer Phone: ${order.customer_phone}\nDelivery Boy: ${delivery.delivery_boy || 'TBD'}\n\nNotes: ${order.notes || 'None'}`,
          ...timeSlot(start, end),
          colorId: '10', // green
          reminders: {
            useDefault: false,
            overrides: [
              { method: 'popup', minutes: 60 },
              { method: 'popup', minutes: 30 },
            ],
          },
        },
      });

      logger.info({ order_id: order.order_id, event_id: response.data.id }, 'Calendar event created');
      return response.data.id;
    } catch (error) {
      logger.error({ error, order }, 'Failed to create calendar event');
      throw error;
    }
  }

  // Creates a 30-minute event at 09:00 tomorrow. Failures are logged, not thrown:
  // the inventory check calls this and must not fail on a calendar error.
  async createLowStockAlert(flower: string, quantity: number, threshold: number): Promise<void> {
    try {
      const start = new Date();
      start.setDate(start.getDate() + 1);
      start.setHours(9, 0, 0, 0);
      const end = new Date(start.getTime() + 30 * 60000);

      await this.calendar.events.insert({
        calendarId: this.calendarId,
        resource: {
          summary: `⚠️ LOW STOCK: ${flower}`,
          description: `Current stock: ${quantity} units\nThreshold: ${threshold} units\n\nPlease restock ${flower} as soon as possible.`,
          ...timeSlot(start, end),
          colorId: '11', // red
        },
      });

      logger.info({ flower, quantity }, 'Low stock alert added to calendar');
    } catch (error) {
      logger.error({ error }, 'Failed to create low stock alert');
    }
  }
}
