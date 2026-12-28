import { pendingRow } from '../payment/paymentReview';
import { google } from 'googleapis';
import { todayIST } from '../business/dates';
import logger from '../utils/logger';
import { Order, InventoryItem, Delivery, DailyLog, OrderStatus, RecurringOrder, RecurringFrequency, RecurringStatus, ACTIVE_ORDER_STATUSES } from '../types';
import { DataStore, RecurringOrderUpdate } from './dataStore';
import { samePhone } from '../utils/ids';

// Row 1 is the header, so the data row at index i sits on sheet row i + 2.
const sheetRow = (index: number): number => index + 2;

const RECURRING_COLUMN: Record<string, string> = { quantity: 'E', next_date: 'H', status: 'I', notes: 'M' };

export class GoogleSheetsManager implements DataStore {
  private sheets: any;
  private spreadsheetId: string;

  constructor(credentialsPath: string, spreadsheetId: string) {
    this.spreadsheetId = spreadsheetId;
    this.initializeAuth(credentialsPath);
  }

  private async initializeAuth(credentialsPath: string): Promise<void> {
    try {
      // Typed any: googleapis' sheets() overloads reject the union getClient() returns.
      const auth: any = await new google.auth.GoogleAuth({
        keyFile: credentialsPath,
        scopes: [
          'https://www.googleapis.com/auth/spreadsheets',
          'https://www.googleapis.com/auth/calendar'
        ],
      }).getClient();
      this.sheets = google.sheets({ version: 'v4', auth });
      logger.info('Google Sheets authenticated successfully');
    } catch (error) {
      logger.error({ error }, 'Failed to initialize Google Sheets auth');
      throw error;
    }
  }

  // Logs a failure together with its context, then rethrows it.
  private async logFailure<T>(message: string, context: object, operation: () => Promise<T>): Promise<T> {
    try {
      return await operation();
    } catch (error) {
      logger.error({ error, ...context }, message);
      throw error;
    }
  }

  // Returns the values in a range, or [] if the read fails.
  private async fetchRows(range: string, failure: string): Promise<any[][]> {
    try {
      const response = await this.sheets.spreadsheets.values.get({
        spreadsheetId: this.spreadsheetId,
        range,
      });
      return response.data.values || [];
    } catch (error) {
      logger.error({ error }, failure);
      return [];
    }
  }

  private async updateValues(range: string, values: unknown[][]): Promise<void> {
    await this.sheets.spreadsheets.values.update({
      spreadsheetId: this.spreadsheetId,
      range,
      valueInputOption: 'RAW',
      resource: { values },
    });
  }

  private async appendValues(range: string, row: unknown[]): Promise<void> {
    await this.sheets.spreadsheets.values.append({
      spreadsheetId: this.spreadsheetId,
      range,
      valueInputOption: 'RAW',
      resource: { values: [row] },
    });
  }

  // Writes single cells in one request.
  private async writeCells(cells: Array<[string, unknown]>): Promise<void> {
    await this.sheets.spreadsheets.values.batchUpdate({
      spreadsheetId: this.spreadsheetId,
      resource: {
        data: cells.map(([range, value]) => ({ range, values: [[value]] })),
        valueInputOption: 'RAW',
      },
    });
  }

  // Inventory
  async getAllInventory(): Promise<InventoryItem[]> {
    const rows = await this.fetchRows('Inventory!A2:H', 'Failed to get inventory');
    return rows.map((row: any[]) => ({
      item_name: row[0] || '',
      quantity: parseInt(row[1]) || 0,
      unit_price: parseFloat(row[2]) || 0,
      cost_price: parseFloat(row[3]) || 0,
      max_stock: parseInt(row[4]) || 100,
      last_updated: row[5] || new Date().toISOString(),
      language_names: row[6] || ''
    }));
  }

  async updateInventory(itemName: string, quantityChange: number): Promise<void> {
    await this.logFailure('Failed to update inventory', { itemName }, async () => {
      const inventory = await this.getAllInventory();
      const index = inventory.findIndex(i => i.item_name.toLowerCase() === itemName.toLowerCase());
      if (index === -1) {
        logger.warn({ item_name: itemName }, 'Inventory item not found');
        return;
      }

      const row = sheetRow(index);
      const newQuantity = inventory[index].quantity + quantityChange;
      await this.writeCells([
        [`Inventory!B${row}`, newQuantity],
        [`Inventory!F${row}`, new Date().toISOString()]
      ]);
      logger.info({ item_name: itemName, quantity_change: quantityChange, new_quantity: newQuantity }, 'Inventory updated');
    });
  }

  // Orders
  async addOrder(order: Order): Promise<void> {
    await this.logFailure('Failed to append order', { order }, async () => {
      await this.appendValues('Orders!A:N', [
        order.order_id,
        order.customer_name,
        order.customer_phone,
        order.items,
        order.quantity,
        order.amount,
        order.payment_status || 'PENDING',
        order.payment_id || '',
        order.order_date || new Date().toISOString(),
        order.date,
        order.delivery_boy || '',
        order.status || 'PENDING',
        order.notes || '',
        order.language || 'en'
      ]);
      logger.info({ order_id: order.order_id }, 'Order appended to Google Sheets');
    });
  }

  async getAllOrders(): Promise<Order[]> {
    const rows = await this.fetchRows('Orders!A2:N', 'Failed to get orders');
    return rows.map((row: any[]): Order => ({
      order_id: row[0],
      customer_name: row[1],
      customer_phone: row[2],
      items: row[3],
      quantity: parseInt(row[4]) || 0,
      amount: parseFloat(row[5]) || 0,
      payment_status: row[6] || 'PENDING',
      payment_id: row[7] || '',
      order_date: row[8],
      date: row[9] || '',
      delivery_boy: row[10] || '',
      status: (row[11] || 'PENDING') as OrderStatus,
      notes: row[12] || '',
      language: row[13] || 'en'
    }));
  }

  async getOrderById(orderId: string): Promise<Order | null> {
    const orders = await this.getAllOrders();
    return orders.find(o => o.order_id === orderId) || null;
  }

  async getOrdersByDate(date: string): Promise<Order[]> {
    const orders = await this.getAllOrders();
    return orders.filter(o => o.date === date);
  }

  async getUpcomingOrderByCustomerPhone(phone: string): Promise<Order | null> {
    const orders = await this.getAllOrders();
    const today = todayIST();
    const upcoming = orders
      .filter(o =>
        o.customer_phone === phone &&
        o.date >= today &&
        ACTIVE_ORDER_STATUSES.includes(o.status)
      )
      .sort((a, b) => a.date.localeCompare(b.date));
    return upcoming[0] || null;
  }

  // Sheet row of an order, or null when it is not on the sheet.
  private async findOrderRow(orderId: string): Promise<number | null> {
    const orders = await this.getAllOrders();
    const index = orders.findIndex(o => o.order_id === orderId);
    return index === -1 ? null : sheetRow(index);
  }

  async updateOrderStatus(orderId: string, status: OrderStatus, notes?: string): Promise<void> {
    await this.logFailure('Failed to update order status', { orderId }, async () => {
      const row = await this.findOrderRow(orderId);
      if (row === null) {
        logger.warn({ order_id: orderId }, 'Order not found');
        return;
      }

      const cells: Array<[string, unknown]> = [[`Orders!L${row}`, status]];
      if (notes) cells.push([`Orders!M${row}`, notes]);
      await this.writeCells(cells);
      logger.info({ order_id: orderId, status }, 'Order status updated');
    });
  }

  async updateOrderDate(orderId: string, newDate: string): Promise<void> {
    await this.logFailure('Failed to update order date', { orderId }, async () => {
      const row = await this.findOrderRow(orderId);
      if (row === null) {
        logger.warn({ order_id: orderId }, 'Order not found');
        return;
      }

      await this.updateValues(`Orders!J${row}`, [[newDate]]);
      logger.info({ order_id: orderId, new_date: newDate }, 'Order date updated');
    });
  }

  async confirmOrderPayment(expected: Order, receipt: string): Promise<boolean> {
    // One batch for the receipt and status. Sheets does not lock out external editors.
    const orders = await this.getAllOrders();
    const index = pendingRow(orders, expected, receipt);
    if (index < 0) return false;
    const row = sheetRow(index);
    await this.writeCells([
      [`Orders!G${row}`, 'PAID'],
      [`Orders!H${row}`, receipt],
      [`Orders!L${row}`, 'CONFIRMED']
    ]);
    return true;
  }

  // Recurring orders (Recurring_Orders tab, columns A:M)
  async addRecurringOrder(recurring: RecurringOrder): Promise<void> {
    await this.logFailure('Failed to append recurring order', { recurring }, async () => {
      await this.appendValues('Recurring_Orders!A:M', [
        recurring.recurring_id,
        recurring.customer_phone,
        recurring.customer_name,
        recurring.items,
        recurring.quantity,
        recurring.frequency,
        recurring.day,
        recurring.next_date,
        recurring.status,
        recurring.amount,
        recurring.language || 'en',
        recurring.created_date || new Date().toISOString(),
        recurring.notes || ''
      ]);
      logger.info({ recurring_id: recurring.recurring_id }, 'Recurring order appended to Google Sheets');
    });
  }

  async getAllRecurringOrders(): Promise<RecurringOrder[]> {
    const rows = await this.fetchRows('Recurring_Orders!A2:M', 'Failed to get recurring orders');
    return rows.map((row: any[]): RecurringOrder => ({
      recurring_id: row[0] || '',
      customer_phone: row[1] || '',
      customer_name: row[2] || '',
      items: row[3] || '',
      quantity: parseInt(row[4]) || 0,
      frequency: (row[5] || 'WEEKLY') as RecurringFrequency,
      day: parseInt(row[6]) || 0,
      next_date: row[7] || '',
      status: (row[8] || 'ACTIVE') as RecurringStatus,
      amount: parseFloat(row[9]) || 0,
      language: row[10] || 'en',
      created_date: row[11] || '',
      notes: row[12] || ''
    }));
  }

  async getRecurringOrdersByCustomerPhone(phone: string): Promise<RecurringOrder[]> {
    const all = await this.getAllRecurringOrders();
    return all.filter(r => samePhone(r.customer_phone, phone));
  }

  async updateRecurringOrder(recurringId: string, updates: RecurringOrderUpdate): Promise<void> {
    await this.logFailure('Failed to update recurring order', { recurringId }, async () => {
      const all = await this.getAllRecurringOrders();
      const index = all.findIndex(r => r.recurring_id === recurringId);
      if (index === -1) {
        logger.warn({ recurring_id: recurringId }, 'Recurring order not found');
        return;
      }

      const row = sheetRow(index);
      const cells = Object.entries(updates)
        .filter(([field]) => RECURRING_COLUMN[field])
        .map(([field, value]): [string, unknown] => [`Recurring_Orders!${RECURRING_COLUMN[field]}${row}`, value]);
      if (cells.length === 0) return;

      await this.writeCells(cells);
      logger.info({ recurring_id: recurringId, updates }, 'Recurring order updated');
    });
  }

  // The Sheets store has no Deliveries tab; delivery-boy assignment is an
  // Excel-mode feature. These satisfy DataStore without pretending to work.
  async getDeliveryByOrderId(orderId: string): Promise<Delivery | null> {
    logger.debug({ order_id: orderId }, 'Deliveries not tracked in Google Sheets store');
    return null;
  }

  async updateDeliveryStatus(deliveryId: string, _status: Delivery['status']): Promise<void> {
    logger.debug({ delivery_id: deliveryId }, 'Deliveries not tracked in Google Sheets store');
  }

  // Daily logs
  async addDailyLog(log: DailyLog): Promise<void> {
    await this.logFailure('Failed to append daily log', { date: log.date }, async () => {
      await this.appendValues('Daily_Logs!A:H', [
        log.date,
        log.total_orders,
        log.delivered_orders,
        log.canceled_orders,
        log.total_sales,
        log.total_costs,
        log.profit,
        log.notes
      ]);
      logger.info({ date: log.date }, 'Daily log appended to Google Sheets');
    });
  }

  // Creates whichever of the expected tabs are missing.
  async initializeSheets(): Promise<void> {
    try {
      const spreadsheet = await this.sheets.spreadsheets.get({
        spreadsheetId: this.spreadsheetId,
      });
      const titles: string[] = spreadsheet.data.sheets.map((s: any) => s.properties.title);

      const creators: Array<[string, () => Promise<void>]> = [
        ['Inventory', () => this.createInventorySheet()],
        ['Orders', () => this.createOrdersSheet()],
        ['FAQ', () => this.createFAQSheet()],
        ['Daily_Logs', () => this.createDailyLogsSheet()],
        ['Recurring_Orders', () => this.createRecurringOrdersSheet()],
      ];
      for (const [title, create] of creators) {
        if (!titles.includes(title)) await create();
      }

      logger.info('Google Sheets initialized');
    } catch (error) {
      logger.error({ error }, 'Failed to initialize sheets');
    }
  }

  private async createInventorySheet(): Promise<void> {
    const now = new Date().toISOString();
    await this.updateValues('Inventory!A1:G4', [
      ['flower_name', 'quantity', 'unit_price', 'cost_price', 'max_stock', 'last_updated', 'language_names'],
      ['Roses', 100, 50, 30, 200, now, 'Roses|ورد|गुलाब|گلاب'],
      ['Lilies', 60, 60, 35, 150, now, 'Lilies|زنبق|कुमुदिनी|للی'],
      ['Tulips', 40, 45, 25, 100, now, 'Tulips|توليب|ट्यूलिप|ٹیولپ']
    ]);
  }

  private async createOrdersSheet(): Promise<void> {
    await this.updateValues('Orders!A1:N1', [
      ['order_id', 'customer_name', 'customer_phone', 'items', 'quantity', 'total_amount', 'payment_status', 'payment_id', 'order_date', 'delivery_date', 'delivery_boy', 'status', 'notes', 'language']
    ]);
  }

  // values.update can't create a missing tab, so the tab is added first.
  private async addTab(title: string): Promise<void> {
    await this.sheets.spreadsheets.batchUpdate({
      spreadsheetId: this.spreadsheetId,
      resource: { requests: [{ addSheet: { properties: { title } } }] },
    });
  }

  private async createDailyLogsSheet(): Promise<void> {
    await this.addTab('Daily_Logs');
    await this.updateValues('Daily_Logs!A1:H1', [
      ['date', 'total_orders', 'delivered_orders', 'canceled_orders', 'total_sales', 'total_costs', 'profit', 'notes']
    ]);
  }

  private async createRecurringOrdersSheet(): Promise<void> {
    await this.addTab('Recurring_Orders');
    await this.updateValues('Recurring_Orders!A1:M1', [
      ['recurring_id', 'customer_phone', 'customer_name', 'items', 'quantity', 'frequency', 'day', 'next_date', 'status', 'amount', 'language', 'created_date', 'notes']
    ]);
  }

  private async createFAQSheet(): Promise<void> {
    await this.updateValues('FAQ!A1:J2', [
      ['question_en', 'answer_en', 'question_ar', 'answer_ar', 'question_hi', 'answer_hi', 'question_ur', 'answer_ur', 'category', 'keywords'],
      [
        'What flowers do you have?',
        'We have roses, lilies, tulips and more. Check our inventory!',
        'ما هي الزهور المتوفرة؟',
        'لدينا الورد والزنبق والتوليب والمزيد',
        'आपके पास कौन से फूल हैं?',
        'हमारे पास गुलाब, कुमुदिनी, ट्यूलिप और बहुत कुछ है',
        'آپ کے پاس کون سے پھول ہیں؟',
        'ہمارے پاس گلاب، للی، ٹیولپ اور بہت کچھ ہے',
        'inventory',
        'flowers,available,have,stock'
      ]
    ]);
  }
}
