import { BusinessDb } from './db';
import { ChatTool } from '../llm/provider';
import { DelSheetRow, dueRows } from './delSheet';
import { buildProcurement, loadFlowers, loadRecipes } from './assignment';
import { renewalsDue } from './paymentRun';
import { findCustomersByName } from './groupUpdates';
import { addDays } from './dates';
import { CustomerRecord } from './actions';
import { lookupShopPolicy, SHOP_POLICY_TOPICS, ShopPolicyTopic } from './shopHandbook';
import { getDeliveryEvidence, getSourceFreshness } from './deliveryEvidence';

export interface QaToolContext {
  db: BusinessDb;
  today: string;
}

interface QaArguments {
  date?: string;
  name?: string;
  field?: string;
  zone?: string;
  limit?: number;
  topic?: ShopPolicyTopic;
}

interface ArgumentSchema {
  type: 'string' | 'integer';
  description: string;
  maxLength?: number;
  minLength?: number;
  minimum?: number;
  maximum?: number;
  enum?: string[];
}

const nameArg: ArgumentSchema = { type: 'string', minLength: 1, maxLength: 100, description: 'Literal name' };
const zoneArg: ArgumentSchema = { ...nameArg, description: 'Exact delivery zone, ignoring case' };
const dateArg: ArgumentSchema = { type: 'string', description: 'today, tomorrow, yesterday, or a calendar date YYYY-MM-DD', maxLength: 10 };
const limitArg: ArgumentSchema = { type: 'integer', minimum: 1, maximum: 50, description: 'Maximum number of rows to list. Totals cover all matches.' };
const customerField: ArgumentSchema = {
  type: 'string', enum: ['balance', 'next_delivery', 'subscription', 'address', 'restrictions'],
  description: 'Detail requested. Omit for a short profile.'
};

type Fields = Partial<Record<keyof QaArguments, ArgumentSchema>>;

function defineTool<Name extends string, Data>(
  name: Name, description: string, properties: Fields, required: Array<keyof QaArguments>,
  query: (context: QaToolContext, args: QaArguments) => Data
) {
  return {
    name, description,
    parameters: { type: 'object', properties, required, additionalProperties: false },
    read(context: QaToolContext, args: QaArguments) {
      return { name, data: query(context, args) };
    }
  };
}

function resolveDate(date: string, today: string): string {
  if (date === 'today') return today;
  if (date === 'tomorrow') return addDays(today, 1);
  if (date === 'yesterday') return addDays(today, -1);
  return date;
}

export function pendingCollections(db: BusinessDb, limit: number, zone?: string) {
  const rows = db.prepare(`
    SELECT c.id, c.name, c.zone, SUM(cy.collect) AS owed,
           SUM(SUM(cy.collect)) OVER () AS total, COUNT(*) OVER () AS customer_count
    FROM cycles cy
    JOIN subscriptions s ON cy.subscription_id = s.id
    JOIN customers c ON s.customer_id = c.id
    WHERE cy.payment_status = 'PENDING' AND cy.collect > 0 AND s.status = 'ACTIVE'
      AND (@zone IS NULL OR TRIM(c.zone) = @zone COLLATE NOCASE)
    GROUP BY c.id ORDER BY owed DESC, c.id LIMIT @limit
  `).all({ limit, zone: zone ?? null }) as Array<{
    id: string; name: string; zone: string; owed: number; total: number; customer_count: number;
  }>;
  return {
    totalPending: rows[0]?.total ?? 0, customerCount: rows[0]?.customer_count ?? 0, zone,
    topDebtors: rows.map(({ id, name, zone, owed }) => ({ id, name, zone, owed }))
  };
}

function stagedGroupMessageCount(db: BusinessDb): number {
  return (db.prepare('SELECT COUNT(*) AS n FROM group_messages WHERE processed_at IS NULL').get() as { n: number }).n;
}

function byZone(rows: DelSheetRow[]): Record<string, number> {
  const counts = new Map<string, number>();
  for (const row of rows) {
    const zone = row.zone || 'Unassigned zone';
    counts.set(zone, (counts.get(zone) ?? 0) + 1);
  }
  return Object.fromEntries(counts);
}

interface Subscription {
  id: number; package_name: string; pack_amount: number; frequency: string;
  day: string; day2: string; time_slot: string; status: string;
}

function findCustomers({ db, today }: QaToolContext, input: QaArguments) {
  const term = input.name!;
  const byId = db.prepare(`
    SELECT id, name, phones, address, zone FROM customers WHERE id = ? COLLATE NOCASE
  `).get(term.replace(/^#/, '').trim()) as CustomerRecord | undefined;
  const matches = byId ? [byId] : term.startsWith('#') ? [] : findCustomersByName(db, term);
  return matches.map(customer => {
    const subscription = db.prepare(`
      SELECT id, package_name, pack_amount, frequency, day, day2, time_slot, status
      FROM subscriptions WHERE customer_id = ?
      ORDER BY (status <> 'CLOSED') DESC, id DESC LIMIT 1
    `).get(customer.id) as Subscription | undefined;
    // Use the same active scope as pendingCollections. Never hide a pending
    // historical entry or fold it into this route's collection amount.
    const owed = db.prepare(`
      SELECT COALESCE(SUM(CASE WHEN s.status='ACTIVE' THEN cy.collect END),0) AS owed,
             COALESCE(SUM(CASE WHEN s.status<>'ACTIVE' THEN cy.collect END),0) AS inactive
      FROM cycles cy
      JOIN subscriptions s ON cy.subscription_id = s.id
      WHERE s.customer_id = ? AND cy.payment_status = 'PENDING' AND cy.collect > 0
    `).get(customer.id) as { owed: number; inactive:number };
    const nextDelivery = db.prepare(`
      SELECT COALESCE(NULLIF(d.changed_date, ''), d.planned_date) AS date FROM deliveries d
      JOIN cycles cy ON d.cycle_id = cy.id JOIN subscriptions s ON cy.subscription_id = s.id
      WHERE s.customer_id = ? AND s.status = 'ACTIVE' AND d.status = 'PLANNED' AND date >= ?
      ORDER BY date LIMIT 1
    `).get(customer.id, today) as { date: string } | undefined;
    const restrictions = db.prepare('SELECT flower FROM restrictions WHERE customer_id = ? ORDER BY flower')
      .pluck().all(customer.id) as string[];
    return {
      id: customer.id, name: customer.name, address: customer.address, zone: customer.zone,
      subscription: subscription ?? null, amountOwed: owed.owed, inactivePending:owed.inactive, nextDelivery: nextDelivery?.date ?? null,
      recentRemarks: (customer as { remarks?: string }).remarks?.slice(-300) ?? '', restrictions
    };
  });
}

const TOOLS = [
  defineTool('get_delivery_evidence',
    'Raw scheduled records, recorded DELIVERED statuses, unverified imported feedback, and saved sheet versions for one explicit date. These sources do not prove completed deliveries.',
    { date: dateArg }, ['date'], ({ db, today }, input) => getDeliveryEvidence(db, resolveDate(input.date!, today), today)),
  defineTool('get_source_freshness',
    'Latest stored chat and feedback dates, unprocessed messages and unresolved reviews. Source age does not prove synchronization completeness.',
    {}, [], ({ db, today }) => getSourceFreshness(db, today)),
  defineTool('find_customer',
    'Look up the profile, current balance, next delivery, restrictions or address of a named customer or exact customer ID.',
    { name: { ...nameArg, description: 'Name or exact customer ID such as #401' }, field: customerField }, ['name'], findCustomers),
  defineTool('get_deliveries',
    'Scheduled delivery-sheet rows for one day, including sheet revenue and amount to collect. Not actual completed delivery evidence. Optionally filter by exact zone.',
    { date: dateArg, zone: zoneArg, limit: limitArg }, [], ({ db, today }, input) => {
      const date = resolveDate(input.date ?? 'today', today);
      const all = dueRows(db, date);
      const zone = input.zone?.toLowerCase();
      const rows = zone ? all.filter(row => row.zone.trim().toLowerCase() === zone) : all;
      return {
        date, zone: input.zone, count: rows.length, byZone: byZone(rows),
        totalRevenue: rows.reduce((sum, row) => sum + row.revenue, 0),
        totalToCollect: rows.reduce((sum, row) => sum + (row.collect || 0), 0),
        deliveries: rows.slice(0, input.limit ?? rows.length).map(row => ({
          id: row.id, name: row.name, zone: row.zone, timeSlot: row.timeSlot, package: row.packageName,
          pack: row.pack, revenue: row.revenue, collect: row.collect || 0
        }))
      };
    }),
  defineTool('get_pending_collections',
    'Current pending balances across active subscriptions, with the total and customers ranked by amount due.',
    { limit: limitArg, zone: zoneArg }, [], ({ db }, input) => pendingCollections(db, input.limit ?? 10, input.zone)),
  defineTool('get_procurement',
    'Estimated buying list for automatically assigned flowers on a given delivery sheet. Defaults to tomorrow.',
    { date: dateArg }, [], ({ db, today }, input) => {
      const date = resolveDate(input.date ?? 'tomorrow', today);
      const rows = dueRows(db, date);
      const lines = buildProcurement(rows.map(row => row.assigned), loadFlowers(db));
      return {
        date, lines, manualRows: rows.filter(row => row.assigned.length === 0).length,
        estimatedTotal: lines.reduce((sum, line) => sum + line.estimatedCost, 0)
      };
    }),
  defineTool('get_renewals_due',
    'Active subscriptions whose last scheduled delivery fell in the previous 21 days and have no later delivery.',
    {}, [], ({ db, today }) => renewalsDue(db, today).map(renewal => ({
      customerId: renewal.customerId, name: renewal.name, package: renewal.packageName,
      packAmount: renewal.packAmount, lastDelivery: renewal.lastDelivery, daysSince: renewal.daysSince
    }))),
  defineTool('get_review_queue',
    'Unresolved staff updates requiring review, their reasons, and the count of staged updates waiting for processing.',
    {}, [], ({ db }) => {
      const items = db.prepare(`
        SELECT l.id, m.message_text, l.action_taken, l.escalation_reason, l.created_at, COUNT(*) OVER () AS total
        FROM group_update_log l JOIN group_messages m ON m.id = l.message_id
        WHERE l.escalated = 1 AND l.resolved_at IS NULL
        ORDER BY l.id DESC LIMIT 30
      `).all() as Array<{
        id: number; message_text: string; action_taken: string; escalation_reason: string; created_at: string; total: number;
      }>;
      return {
        unresolvedCount: items[0]?.total ?? 0, unresolvedReviewItems: items,
        unprocessedStagedMessages: stagedGroupMessageCount(db)
      };
    }),
  defineTool('get_business_overview',
    'Daily overview of delivery counts today and tomorrow, sheet revenue, pending collections, renewals, and staged updates.',
    {}, [], ({ db, today }) => {
      const summarize = (date: string) => {
        const rows = dueRows(db, date);
        return { date, count: rows.length, revenue: rows.reduce((sum, row) => sum + row.revenue, 0), byZone: byZone(rows) };
      };
      return {
        today: summarize(today), tomorrow: summarize(addDays(today, 1)),
        pendingCollectionsTotal: pendingCollections(db, 1).totalPending,
        renewalsDue: renewalsDue(db, today).length, stagedGroupUpdates: stagedGroupMessageCount(db)
      };
    }),
  defineTool('get_shop_policy',
    'Shop handbook rules for subscription cycles, flower selection, holds, replacements or payment reminders.',
    { topic: { type: 'string', enum: [...SHOP_POLICY_TOPICS], description: 'Which policy to retrieve from the shop handbook' } },
    ['topic'], (_context, input) => lookupShopPolicy(input.topic!)),
  defineTool('get_pack_recipe',
    'Seasonal stem count and premium flower choices recorded for a subscription pack. Omit name to list recorded recipes.',
    { name: { ...nameArg, description: 'Exact subscription pack name, such as Bliss' } }, [], ({ db }, input) => {
      const recipes = [...loadRecipes(db).values()].sort((a, b) => a.packageName.localeCompare(b.packageName));
      const name = input.name?.toLowerCase();
      return name ? recipes.filter(recipe => recipe.packageName.toLowerCase() === name) : recipes;
    })
];

export function qaToolDefinitions(): ChatTool[] {
  return TOOLS.map(({ name, description, parameters }) => ({ name, description, parameters }));
}

function checkedTool(name: string, input: Record<string, unknown>) {
  const tool = TOOLS.find(candidate => candidate.name === name);
  if (!tool) throw new Error(`Unknown tool "${name}"`);
  if (!input || typeof input !== 'object' || Array.isArray(input) ||
      (Object.getPrototypeOf(input) !== Object.prototype && Object.getPrototypeOf(input) !== null)) {
    throw new Error('Tool arguments must be an object');
  }
  const { properties, required } = tool.parameters;
  for (const field of required) {
    if (!Object.prototype.hasOwnProperty.call(input, field)) throw new Error(`${field} is required`);
  }
  const args: Record<string, string | number> = {};
  for (const [key, raw] of Object.entries(input)) {
    if (!Object.prototype.hasOwnProperty.call(properties, key)) throw new Error(`Unknown argument "${key}" for ${name}`);
    const field = properties[key as keyof QaArguments]!;
    if (field.type === 'integer') {
      if (typeof raw !== 'number' || !Number.isInteger(raw) || raw < field.minimum! || raw > field.maximum!) {
        throw new Error(`${key} must be a whole number from ${field.minimum} to ${field.maximum}`);
      }
      args[key] = raw;
      continue;
    }
    if (typeof raw !== 'string' || !raw.trim() || raw.length > (field.maxLength ?? 100)) {
      throw new Error(`${key} must be a short, nonempty string`);
    }
    const value = raw.trim();
    if (field.enum && !field.enum.includes(value)) throw new Error(`Unknown ${key} option`);
    if ((key === 'name' || key === 'zone') && (/[%_\u0000-\u001f\u007f]/u.test(value) || !/[\p{L}\p{N}]/u.test(value))) {
      throw new Error(`Use a literal ${key}`);
    }
    if (key === 'date' && !['today', 'tomorrow', 'yesterday'].includes(value)) {
      const parsed = new Date(`${value}T00:00:00Z`);
      if (!/^\d{4}-\d\d-\d\d$/.test(value) || value.startsWith('0000') || !Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) {
        throw new Error('Use today, tomorrow, yesterday or a real date in YYYY-MM-DD format');
      }
    }
    args[key] = value;
  }
  return { tool, args };
}

export function validateQaToolCall(name: string, input: Record<string, unknown>): void {
  checkedTool(name, input);
}

export function readQaTool(context: QaToolContext, name: string, input: Record<string, unknown>) {
  const { tool, args } = checkedTool(name, input);
  return tool.read(context, args);
}

/** Cloud callers receive structured errors as tool results so they can correct an invalid call. */
export function executeQaTool(context: QaToolContext, name: string, input: Record<string, unknown>): string {
  try {
    return JSON.stringify(readQaTool(context, name, input).data);
  } catch (error) {
    return JSON.stringify({ error: (error as Error).message });
  }
}
