import * as cron from 'node-cron';
import { OllamaClient } from '../llm/ollama';
import { DataStore } from '../data/dataStore';
import { MessageSender } from '../bot/messageSender';
import { parseItems } from '../utils/orderItems';
import logger from '../utils/logger';
import { DailySummary, InventoryItem, Order } from '../types';
import { BUSINESS_TZ } from '../business/dates';

export class DailySummaryGenerator {
  private ollamaClient: OllamaClient;
  private excelManager: DataStore;
  private bot: MessageSender;
  private ownerNumbers: string[];
  private summaryTime: string;
  private cronJob: cron.ScheduledTask | null = null;

  constructor(
    ollamaClient: OllamaClient,
    excelManager: DataStore,
    bot: MessageSender,
    ownerNumbers: string[],
    summaryTime: string = '22:00'
  ) {
    this.ollamaClient = ollamaClient;
    this.excelManager = excelManager;
    this.bot = bot;
    this.ownerNumbers = ownerNumbers;
    this.summaryTime = summaryTime;
  }

  start(): void {
    const [hour, minute] = this.summaryTime.split(':').map(Number);
    const cronExpression = `${minute} ${hour} * * *`;

    this.cronJob = cron.schedule(cronExpression, async () => {
      logger.info('Daily summary cron job triggered');
      await this.generateAndSendSummary();
    }, { timezone: BUSINESS_TZ });

    logger.info({ schedule: cronExpression, time: this.summaryTime, timezone: BUSINESS_TZ }, 'Daily summary scheduler started');
  }

  stop(): void {
    if (this.cronJob) {
      this.cronJob.stop();
      logger.info('Daily summary scheduler stopped');
    }
  }

  async generateAndSendSummary(date?: string): Promise<DailySummary | null> {
    const targetDate = date || new Date().toISOString().split('T')[0];
    try {
      logger.info({ date: targetDate }, 'Generating daily summary');

      const dayOrders = (await this.excelManager.getAllOrders()).filter(order => order.date === targetDate);
      if (dayOrders.length === 0) {
        logger.info({ date: targetDate }, 'No orders for this date');
        await this.sendNoOrdersMessage(targetDate);
        return null;
      }

      const delivered = dayOrders.filter(o => o.status === 'DELIVERED');
      const totalOrders = dayOrders.length;
      const deliveredOrders = delivered.length;
      const canceledOrders = dayOrders.filter(o => o.status === 'CANCELED').length;
      const totalRevenue = delivered.reduce((sum, order) => sum + order.amount, 0);

      const inventory = await this.excelManager.getAllInventory();
      const { totalCosts, inventoryUsed } = this.inventoryUsage(delivered, inventory);
      const profit = totalRevenue - totalCosts;

      const summaryData: Omit<DailySummary, 'report'> = {
        date: targetDate,
        totalOrders,
        deliveredOrders,
        canceledOrders,
        totalRevenue,
        totalCosts,
        profit,
        inventoryUsed,
        inventoryRemaining: inventory.map(item => ({ item: item.item_name, quantity: item.quantity }))
      };

      const report = await this.ollamaClient.generateDailySummary(summaryData);

      await this.excelManager.addDailyLog({
        date: targetDate,
        total_orders: totalOrders,
        delivered_orders: deliveredOrders,
        canceled_orders: canceledOrders,
        total_sales: totalRevenue,
        total_costs: totalCosts,
        profit,
        notes: report
      });

      await this.sendSummaryToOwners(report);
      logger.info({ date: targetDate, profit }, 'Daily summary generated and sent');

      return { ...summaryData, report };
    } catch (error) {
      logger.error({ error }, 'Failed to generate daily summary');
      await this.sendSummaryToOwners("⚠️ Daily Summary Error\n\nThere was an error generating today's business summary. Please check the logs or Excel file manually.");
      return null;
    }
  }

  // Cost of the delivered orders, and units used per flower, priced at each
  // inventory item's cost_price.
  private inventoryUsage(delivered: Order[], inventory: InventoryItem[]) {
    const itemsByName = new Map(inventory.map(item => [item.item_name.toLowerCase(), item]));
    const usage = new Map<string, number>();
    let totalCosts = 0;

    for (const order of delivered) {
      for (const item of parseItems(order.items, order.quantity)) {
        const key = item.name.toLowerCase();
        usage.set(key, (usage.get(key) || 0) + item.quantity);

        const inventoryItem = itemsByName.get(key);
        if (inventoryItem) totalCosts += inventoryItem.cost_price * item.quantity;
      }
    }

    const inventoryUsed = Array.from(usage, ([item, quantity]) => ({ item, quantity }));
    return { totalCosts, inventoryUsed };
  }

  private async sendSummaryToOwners(message: string): Promise<void> {
    if (this.ownerNumbers.length === 0) {
      logger.warn('No owner numbers configured for daily summary');
      return;
    }

    for (const ownerNumber of this.ownerNumbers) {
      try {
        await this.bot.sendMessage(ownerNumber, message);
        logger.info({ owner: ownerNumber }, 'Daily summary sent to owner');

        // Small delay to avoid rate limiting
        await new Promise(resolve => setTimeout(resolve, 1000));
      } catch (error) {
        logger.error({ error, owner: ownerNumber }, 'Failed to send summary to owner');
      }
    }
  }

  private async sendNoOrdersMessage(date: string): Promise<void> {
    const message = `📊 Daily Business Summary - ${date}

No orders were placed or processed today.

This might be a holiday, weekend, or a slow business day. Check the calendar for any scheduled orders.`;

    await this.sendSummaryToOwners(message);
  }

  // Invoked by the owner console's "summary" command.
  async generateNow(): Promise<DailySummary | null> {
    logger.info('Manual daily summary generation triggered');
    return this.generateAndSendSummary();
  }
}
