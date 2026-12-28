import { pendingRow } from '../payment/paymentReview';
import * as XLSX from 'xlsx';
import * as fs from 'fs';
import * as path from 'path';
import * as lockfile from 'proper-lockfile';
import { todayIST } from '../business/dates';
import logger from '../utils/logger';
import { Order, InventoryItem, Delivery, DailyLog, RecurringOrder, ACTIVE_ORDER_STATUSES } from '../types';
import { DataStore, RecurringOrderUpdate } from './dataStore';
import { samePhone } from '../utils/ids';

const SHEET = {
  orders: 'Orders',
  inventory: 'Inventory',
  deliveries: 'Deliveries',
  dailyLogs: 'Daily_Logs',
  recurring: 'Recurring_Orders'
} as const;

const ORDER_HEADERS = [
  'order_id', 'customer_id', 'customer_name', 'customer_phone', 'date', 'status', 'items', 'quantity', 'amount', 'delivery_boy', 'notes'
];
const INVENTORY_HEADERS = ['item_name', 'quantity', 'unit_price', 'cost_price', 'last_updated'];
const DELIVERY_HEADERS = [
  'delivery_id', 'order_id', 'customer_id', 'customer_name', 'delivery_boy', 'delivery_boy_phone', 'scheduled_date', 'status', 'notes'
];
const DAILY_LOG_HEADERS = ['date', 'total_orders', 'delivered_orders', 'canceled_orders', 'total_sales', 'total_costs', 'profit', 'notes'];
const RECURRING_HEADERS = [
  'recurring_id', 'customer_phone', 'customer_name', 'items', 'quantity',
  'frequency', 'day', 'next_date', 'status', 'amount', 'language', 'created_date', 'notes'
];

const MAX_BACKUPS = 10;

export class ExcelManager implements DataStore {
  private filePath: string;
  private backupPath: string;
  private backupBeforeWrite: boolean;

  constructor(filePath: string, backupPath: string, backupBeforeWrite = true) {
    this.filePath = filePath;
    this.backupPath = backupPath;
    this.backupBeforeWrite = backupBeforeWrite;
    this.initializeFile();
  }

  private initializeFile(): void {
    if (fs.existsSync(this.filePath)) return;

    logger.info({ filePath: this.filePath }, 'Creating new Excel file');
    const now = new Date().toISOString();
    const tabs: Array<[string, unknown[][]]> = [
      [SHEET.orders, [ORDER_HEADERS]],
      [SHEET.inventory, [
        INVENTORY_HEADERS,
        ['Roses', 100, 50, 30, now],
        ['Lilies', 60, 60, 35, now],
        ['Tulips', 40, 45, 25, now]
      ]],
      [SHEET.deliveries, [DELIVERY_HEADERS]],
      [SHEET.dailyLogs, [DAILY_LOG_HEADERS]],
      [SHEET.recurring, [RECURRING_HEADERS]]
    ];

    const workbook = XLSX.utils.book_new();
    for (const [name, rows] of tabs) {
      XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet(rows), name);
    }
    XLSX.writeFile(workbook, this.filePath);
    logger.info({ filePath: this.filePath }, 'Excel file initialized');
  }

  private backupFile(): void {
    if (!this.backupBeforeWrite || !fs.existsSync(this.filePath)) return;

    const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
    const backupFilePath = path.join(this.backupPath, `business_data_${timestamp}.xlsx`);
    fs.copyFileSync(this.filePath, backupFilePath);
    logger.debug({ backupFilePath }, 'Backup created');

    this.cleanOldBackups();
  }

  private cleanOldBackups(): void {
    if (!fs.existsSync(this.backupPath)) return;

    const backups = fs.readdirSync(this.backupPath)
      .filter(name => name.startsWith('business_data_') && name.endsWith('.xlsx'))
      .map(name => {
        const fullPath = path.join(this.backupPath, name);
        return { name, path: fullPath, time: fs.statSync(fullPath).mtime.getTime() };
      })
      .sort((a, b) => b.time - a.time);

    for (const backup of backups.slice(MAX_BACKUPS)) {
      fs.unlinkSync(backup.path);
      logger.debug({ file: backup.name }, 'Old backup deleted');
    }
  }

  private async withFileLock<T>(operation: () => T): Promise<T> {
    const release = await lockfile.lock(this.filePath, { retries: 5 });
    try {
      return operation();
    } finally {
      await release();
    }
  }

  // The backup is taken under the same lock as the read-modify-write it protects.
  private async withLockedWrite<T>(operation: () => T): Promise<T> {
    return this.withFileLock(() => {
      this.backupFile();
      return operation();
    });
  }

  private readWorkbook(): XLSX.WorkBook {
    this.initializeFile();
    return XLSX.readFile(this.filePath);
  }

  // sheet_to_json returns [] for a missing tab, so a tab that is absent reads as empty.
  private sheetRows<T>(workbook: XLSX.WorkBook, sheetName: string): T[] {
    return XLSX.utils.sheet_to_json<T>(workbook.Sheets[sheetName]);
  }

  private saveRows<T>(workbook: XLSX.WorkBook, sheetName: string, rows: T[], header?: string[]): void {
    workbook.Sheets[sheetName] = XLSX.utils.json_to_sheet(rows, header ? { header } : undefined);
    XLSX.writeFile(workbook, this.filePath);
  }

  private async readRows<T>(sheetName: string): Promise<T[]> {
    return this.withFileLock(() => this.sheetRows<T>(this.readWorkbook(), sheetName));
  }

  // Only call from inside withLockedWrite.
  private appendRow<T>(sheetName: string, row: T): void {
    const workbook = this.readWorkbook();
    const rows = this.sheetRows<T>(workbook, sheetName);
    rows.push(row);
    this.saveRows(workbook, sheetName, rows);
  }

  // Changes the first row matching `match` and saves. Returns the row, or undefined
  // when nothing matched, in which case the sheet is not written.
  private updateRow<T>(
    sheetName: string,
    match: (row: T) => boolean,
    change: (row: T) => void,
    header?: string[]
  ): T | undefined {
    const workbook = this.readWorkbook();
    const rows = this.sheetRows<T>(workbook, sheetName);
    const row = rows.find(match);
    if (row) {
      change(row);
      this.saveRows(workbook, sheetName, rows, header);
    }
    return row;
  }

  // Orders
  async getAllOrders(): Promise<Order[]> {
    return this.readRows<Order>(SHEET.orders);
  }

  async getOrderById(orderId: string): Promise<Order | null> {
    const orders = await this.getAllOrders();
    return orders.find(o => o.order_id === orderId) || null;
  }

  async getOrdersByDate(date: string): Promise<Order[]> {
    const orders = await this.getAllOrders();
    return orders.filter(order => order.date === date);
  }

  async getUpcomingOrderByCustomerPhone(phone: string): Promise<Order | null> {
    const today = todayIST();
    const orders = await this.getAllOrders();
    const upcoming = orders
      .filter(o =>
        o.customer_phone === phone &&
        o.date >= today &&
        ACTIVE_ORDER_STATUSES.includes(o.status)
      )
      .sort((a, b) => a.date.localeCompare(b.date));
    return upcoming[0] || null;
  }

  async addOrder(order: Order): Promise<void> {
    return this.withLockedWrite(() => {
      this.appendRow(SHEET.orders, order);
      logger.info({ order_id: order.order_id }, 'Order added');
    });
  }

  async updateOrderStatus(orderId: string, status: Order['status'], notes?: string): Promise<void> {
    return this.withLockedWrite(() => {
      const order = this.updateRow<Order>(SHEET.orders, o => o.order_id === orderId, o => {
        o.status = status;
        if (notes) o.notes = notes;
      });
      if (order) logger.info({ order_id: orderId, status }, 'Order status updated');
    });
  }

  async updateOrderDate(orderId: string, newDate: string): Promise<void> {
    return this.withLockedWrite(() => {
      const order = this.updateRow<Order>(SHEET.orders, o => o.order_id === orderId, o => {
        o.date = newDate;
      });
      if (order) logger.info({ order_id: orderId, new_date: newDate }, 'Order date updated');
    });
  }

  async confirmOrderPayment(expected: Order, receipt: string): Promise<boolean> {
    return this.withLockedWrite(() => {
      const workbook = this.readWorkbook();
      const orders = this.sheetRows<Order>(workbook, SHEET.orders);
      const index = pendingRow(orders, expected, receipt);
      if (index < 0) return false;
      orders[index] = { ...orders[index], status: 'CONFIRMED', payment_status: 'PAID', payment_id: receipt };
      this.saveRows(workbook, SHEET.orders, orders);
      return true;
    });
  }

  // Inventory
  async getAllInventory(): Promise<InventoryItem[]> {
    return this.readRows<InventoryItem>(SHEET.inventory);
  }

  async updateInventory(itemName: string, quantityChange: number): Promise<void> {
    const target = itemName.toLowerCase();
    return this.withLockedWrite(() => {
      const item = this.updateRow<InventoryItem>(SHEET.inventory, i => i.item_name.toLowerCase() === target, i => {
        i.quantity += quantityChange;
        i.last_updated = new Date().toISOString();
      });
      if (item) {
        logger.info({ item_name: itemName, quantity_change: quantityChange, new_quantity: item.quantity }, 'Inventory updated');
      } else {
        logger.warn({ item_name: itemName }, 'Inventory item not found');
      }
    });
  }

  // Recurring orders. Workbooks created before this feature lack the tab, so reads
  // tolerate its absence and the first write creates it.
  async getAllRecurringOrders(): Promise<RecurringOrder[]> {
    return this.readRows<RecurringOrder>(SHEET.recurring);
  }

  async getRecurringOrdersByCustomerPhone(phone: string): Promise<RecurringOrder[]> {
    const all = await this.getAllRecurringOrders();
    return all.filter(r => samePhone(r.customer_phone, phone));
  }

  async addRecurringOrder(recurring: RecurringOrder): Promise<void> {
    return this.withLockedWrite(() => {
      const workbook = this.readWorkbook();
      if (!workbook.Sheets[SHEET.recurring]) {
        XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([RECURRING_HEADERS]), SHEET.recurring);
      }
      const rows = this.sheetRows<RecurringOrder>(workbook, SHEET.recurring);
      rows.push(recurring);
      this.saveRows(workbook, SHEET.recurring, rows, RECURRING_HEADERS);
      logger.info({ recurring_id: recurring.recurring_id }, 'Recurring order added');
    });
  }

  async updateRecurringOrder(recurringId: string, updates: RecurringOrderUpdate): Promise<void> {
    return this.withLockedWrite(() => {
      const recurring = this.updateRow<RecurringOrder>(
        SHEET.recurring,
        r => r.recurring_id === recurringId,
        r => Object.assign(r, updates),
        RECURRING_HEADERS
      );
      if (!recurring) {
        logger.warn({ recurring_id: recurringId }, 'Recurring order not found');
        return;
      }
      logger.info({ recurring_id: recurringId, updates }, 'Recurring order updated');
    });
  }

  // Deliveries
  async getAllDeliveries(): Promise<Delivery[]> {
    return this.readRows<Delivery>(SHEET.deliveries);
  }

  async getDeliveryByOrderId(orderId: string): Promise<Delivery | null> {
    const deliveries = await this.getAllDeliveries();
    return deliveries.find(d => d.order_id === orderId) || null;
  }

  async addDelivery(delivery: Delivery): Promise<void> {
    return this.withLockedWrite(() => {
      this.appendRow(SHEET.deliveries, delivery);
      logger.info({ delivery_id: delivery.delivery_id }, 'Delivery added');
    });
  }

  async updateDeliveryStatus(deliveryId: string, status: Delivery['status']): Promise<void> {
    return this.withLockedWrite(() => {
      const delivery = this.updateRow<Delivery>(SHEET.deliveries, d => d.delivery_id === deliveryId, d => {
        d.status = status;
      });
      if (delivery) logger.info({ delivery_id: deliveryId, status }, 'Delivery status updated');
    });
  }

  // Daily logs
  async addDailyLog(log: DailyLog): Promise<void> {
    return this.withLockedWrite(() => {
      this.appendRow(SHEET.dailyLogs, log);
      logger.info({ date: log.date }, 'Daily log added');
    });
  }
}
