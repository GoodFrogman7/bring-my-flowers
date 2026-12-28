import * as cron from 'node-cron';
import { DataStore } from '../data/dataStore';
import { CalendarManager } from '../calendar/calendarManager';
import { MessageSender } from '../bot/messageSender';
import { responses, formatResponse } from '../i18n/languageDetector';
import logger from '../utils/logger';

type LowStockItem = {
  flower: string;
  quantity: number;
  max: number;
  threshold: number;
  percent: number;
};

export class InventoryMonitor {
  private sheetsManager: DataStore;
  private calendarManager: CalendarManager | null;
  private whatsappBot: MessageSender;
  private ownerNumbers: string[];
  // Keys are "<item>_<calendar day>", so each item alerts at most once per day.
  private alertedItems: Set<string> = new Set();
  private cronJob: cron.ScheduledTask | null = null;

  constructor(
    sheetsManager: DataStore,
    whatsappBot: MessageSender,
    ownerNumbers: string[],
    calendarManager?: CalendarManager
  ) {
    this.sheetsManager = sheetsManager;
    this.whatsappBot = whatsappBot;
    this.ownerNumbers = ownerNumbers;
    this.calendarManager = calendarManager || null;
  }

  start(): void {
    this.cronJob = cron.schedule('0 * * * *', async () => {
      logger.info('Running inventory check');
      await this.checkInventoryLevels();
    });

    logger.info('Inventory monitor started (runs hourly)');

    // The cron only fires on the hour, so also check once now.
    this.checkInventoryLevels();
  }

  stop(): void {
    if (this.cronJob) {
      this.cronJob.stop();
      logger.info('Inventory monitor stopped');
    }
  }

  async checkInventoryLevels(): Promise<void> {
    try {
      const inventory = await this.sheetsManager.getAllInventory();
      const today = new Date().toDateString();
      const lowStockItems: LowStockItem[] = [];

      for (const item of inventory) {
        const maxStock = item.max_stock || 100;
        const threshold = maxStock * 0.2;
        const alertKey = `${item.item_name}_${today}`;

        if (item.quantity < threshold && !this.alertedItems.has(alertKey)) {
          lowStockItems.push({
            flower: item.item_name,
            quantity: item.quantity,
            max: maxStock,
            threshold: Math.round(threshold),
            percent: Math.round((item.quantity / maxStock) * 100)
          });
          this.alertedItems.add(alertKey);
        }
      }

      if (lowStockItems.length > 0) {
        await this.sendLowStockAlerts(lowStockItems);
      }

      for (const key of this.alertedItems) {
        if (!key.endsWith(today)) this.alertedItems.delete(key);
      }
    } catch (error) {
      logger.error({ error }, 'Failed to check inventory levels');
    }
  }

  private async sendLowStockAlerts(items: LowStockItem[]): Promise<void> {
    try {
      const alertLines = items.map(item => formatResponse(responses.low_stock_alert['en'], item));
      const message = `🚨 LOW STOCK ALERTS\n\n${alertLines.join('\n\n')}\n\nPlease restock these items soon!`;

      for (const ownerNumber of this.ownerNumbers) {
        await this.whatsappBot.sendMessage(ownerNumber, message);
        logger.info({ owner: ownerNumber, items_count: items.length }, 'Low stock alert sent');
      }

      if (this.calendarManager) {
        for (const item of items) {
          await this.calendarManager.createLowStockAlert(item.flower, item.quantity, item.threshold);
        }
      }
    } catch (error) {
      logger.error({ error }, 'Failed to send low stock alerts');
    }
  }
}
