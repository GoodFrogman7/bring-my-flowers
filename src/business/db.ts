import Database from 'better-sqlite3';
import * as fs from 'fs';
import * as path from 'path';

/**
 * The business datastore. It is the source of truth; the owner's sheets (Master
 * view, delivery sheet, feedback) are generated from it. See docs/BUSINESS.md.
 *
 *   customers ─ subscriptions ─ cycles ─ deliveries
 *   one_time_orders (B-prefix bouquets) ─ deliveries
 *   restrictions (per customer), flowers + price history (procurement)
 */
const SCHEMA = `
CREATE TABLE IF NOT EXISTS workflow_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS delivery_proposals (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  message_id INTEGER NOT NULL REFERENCES group_messages(id),
  line_number INTEGER NOT NULL,
  source_text TEXT NOT NULL,
  customer_id TEXT NOT NULL DEFAULT '',
  suggested_name TEXT NOT NULL DEFAULT '',
  action TEXT NOT NULL DEFAULT 'REVIEW',
  effective_date TEXT NOT NULL,
  weeks INTEGER NOT NULL DEFAULT 1,
  note TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'PENDING' CHECK(status IN ('PENDING','APPLIED','IGNORED')),
  decision_reason TEXT NOT NULL DEFAULT '',
  decided_at TEXT,
  UNIQUE(message_id,line_number)
);
CREATE TABLE IF NOT EXISTS delivery_notes (
  proposal_id INTEGER PRIMARY KEY REFERENCES delivery_proposals(id),
  customer_id TEXT NOT NULL REFERENCES customers(id),
  date TEXT NOT NULL,
  note TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS sheet_versions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  date TEXT NOT NULL,
  version INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  input_token TEXT NOT NULL,
  rows_json TEXT NOT NULL,
  workbook BLOB NOT NULL,
  UNIQUE(date,version)
);
CREATE TABLE IF NOT EXISTS customers (
  id TEXT PRIMARY KEY,                -- stable numeric ID ('588'), or G-/CP- prefixed
  name TEXT NOT NULL DEFAULT '',
  phones TEXT NOT NULL DEFAULT '',    -- '//'-separated, digits only
  email TEXT NOT NULL DEFAULT '',
  address TEXT NOT NULL DEFAULT '',
  zone TEXT NOT NULL DEFAULT '',
  remarks TEXT NOT NULL DEFAULT '',   -- date-stamped instruction history
  extra_instruction TEXT NOT NULL DEFAULT ''  -- applies to the next delivery
);

CREATE TABLE IF NOT EXISTS subscriptions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  customer_id TEXT NOT NULL REFERENCES customers(id),
  package_name TEXT NOT NULL DEFAULT '',      -- Delight, Bliss, Joy, Corporate…
  pack_amount REAL NOT NULL DEFAULT 0,
  frequency TEXT NOT NULL DEFAULT 'WEEKLY' CHECK (frequency IN ('WEEKLY','BIWEEKLY')),
  day TEXT NOT NULL DEFAULT '',               -- fixed weekday
  day2 TEXT NOT NULL DEFAULT '',              -- second weekday (biweekly)
  time_slot TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','HOLD','CLOSED')),
  is_corporate INTEGER NOT NULL DEFAULT 0,
  is_gift INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_subscriptions_customer ON subscriptions(customer_id);

CREATE TABLE IF NOT EXISTS restrictions (
  customer_id TEXT NOT NULL REFERENCES customers(id),
  flower TEXT NOT NULL,
  PRIMARY KEY (customer_id, flower)
);

-- One row per paid (or owed) block of deliveries. A Master row = a cycle.
CREATE TABLE IF NOT EXISTS cycles (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  subscription_id INTEGER NOT NULL REFERENCES subscriptions(id),
  renewal_date TEXT NOT NULL DEFAULT '',      -- YYYY-MM-DD
  deliveries_planned INTEGER NOT NULL DEFAULT 4,
  pack_amount REAL NOT NULL DEFAULT 0,
  per_delivery_revenue REAL NOT NULL DEFAULT 0,
  payment_status TEXT NOT NULL DEFAULT 'PENDING'
    CHECK (payment_status IN ('COMPLETED','PENDING','IN_PROCESS','COMPLIMENTARY','CANCELLED')),
  payment_mode TEXT NOT NULL DEFAULT '',
  payment_date TEXT NOT NULL DEFAULT '',
  amount_received REAL,
  collect REAL NOT NULL DEFAULT 0,            -- ₹ still to collect
  remarks TEXT NOT NULL DEFAULT '',
  source_row INTEGER                          -- Master row number, for traceability
);
CREATE INDEX IF NOT EXISTS idx_cycles_subscription ON cycles(subscription_id);

CREATE TABLE IF NOT EXISTS deliveries (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  cycle_id INTEGER REFERENCES cycles(id),
  one_time_order_id TEXT REFERENCES one_time_orders(id),
  seq INTEGER NOT NULL DEFAULT 1,             -- 1..4 weekly, 1..8 biweekly
  planned_date TEXT NOT NULL DEFAULT '',
  changed_date TEXT NOT NULL DEFAULT '',      -- reschedule override (weekly)
  status TEXT NOT NULL DEFAULT 'PLANNED'
    CHECK (status IN ('PLANNED','DELIVERED','HELD','SKIPPED','RETURNED')),
  flowers TEXT NOT NULL DEFAULT '',           -- what actually went: "8 Rajni, 1 Asiatic"
  consumables TEXT NOT NULL DEFAULT '',
  delivered_by TEXT NOT NULL DEFAULT '',
  feedback TEXT NOT NULL DEFAULT '',
  cash_collected REAL NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_deliveries_cycle ON deliveries(cycle_id);
CREATE INDEX IF NOT EXISTS idx_deliveries_planned ON deliveries(planned_date);
CREATE INDEX IF NOT EXISTS idx_deliveries_changed ON deliveries(changed_date);

-- Preserve every source row in the review trail when a Master import cannot
-- safely assign a single delivery. No phone numbers or message text are copied.
CREATE TABLE IF NOT EXISTS master_review (
  source_row INTEGER NOT NULL, plan_date TEXT NOT NULL, reason TEXT NOT NULL,
  PRIMARY KEY(source_row,plan_date,reason)
);
CREATE INDEX IF NOT EXISTS idx_master_review_date ON master_review(plan_date);

-- B-prefix bouquets and other one-off sales (a new ID per purchase, by design)
CREATE TABLE IF NOT EXISTS one_time_orders (
  id TEXT PRIMARY KEY,
  customer_name TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL DEFAULT '',
  address TEXT NOT NULL DEFAULT '',
  zone TEXT NOT NULL DEFAULT '',
  date TEXT NOT NULL DEFAULT '',              -- booking date, as the owner's Master records it
  delivery_date TEXT NOT NULL DEFAULT '',     -- day the flowers go out (usually date + 1)
  time_slot TEXT NOT NULL DEFAULT '',
  amount REAL NOT NULL DEFAULT 0,
  description TEXT NOT NULL DEFAULT '',
  payment_status TEXT NOT NULL DEFAULT 'PENDING'
    CHECK (payment_status IN ('COMPLETED','PENDING','IN_PROCESS','COMPLIMENTARY','CANCELLED')),
  remarks TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_one_time_date ON one_time_orders(date);

-- What actually went out, from the daily Feedback sheets. Backs the
-- "never repeat the customer's last 5 flowers" rule.
CREATE TABLE IF NOT EXISTS delivery_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  customer_id TEXT NOT NULL,          -- subscriber ID or B-prefix bouquet ID
  date TEXT NOT NULL,
  flowers TEXT NOT NULL DEFAULT '',   -- "8 Rajni, 1 Asiatic"
  consumables TEXT NOT NULL DEFAULT '',
  delivered_by TEXT NOT NULL DEFAULT '',
  feedback TEXT NOT NULL DEFAULT '',
  cash_collected REAL NOT NULL DEFAULT 0,
  source TEXT NOT NULL DEFAULT ''     -- workbook/tab it came from
);
CREATE INDEX IF NOT EXISTS idx_delivery_log_customer ON delivery_log(customer_id, date);
CREATE UNIQUE INDEX IF NOT EXISTS uq_delivery_log ON delivery_log(customer_id, date, source);

CREATE TABLE IF NOT EXISTS flowers (
  name TEXT PRIMARY KEY,
  sticks_per_bunch INTEGER NOT NULL DEFAULT 10,
  cost_per_bunch REAL NOT NULL DEFAULT 0,
  wastage REAL NOT NULL DEFAULT 0.1,
  class TEXT NOT NULL DEFAULT 'SEASONAL'  -- SEASONAL | PREMIUM (pack card)
);

-- Per-pack composition from the official card (docs/assets/pack-card.jpeg).
-- Keyed by package name because pack amounts collide (Corporate is also 4750).
-- premium_spec JSON: {"mode":"pick_one"|"combine","groups":[{"flowers":[…],"stems":N},…]}
CREATE TABLE IF NOT EXISTS pack_recipes (
  package_name TEXT PRIMARY KEY,      -- lowercase
  seasonal_stems INTEGER NOT NULL,
  premium_spec TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS flower_price_history (
  flower TEXT NOT NULL,
  date TEXT NOT NULL,
  cost_per_bunch REAL NOT NULL,
  PRIMARY KEY (flower, date)
);

-- Staging log for the whitelisted "Updates" WhatsApp group. Each message is
-- written on arrival so nothing is lost if the bot restarts before the nightly job.
CREATE TABLE IF NOT EXISTS group_messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  participant TEXT NOT NULL DEFAULT '',
  message_text TEXT NOT NULL DEFAULT '',
  received_at TEXT NOT NULL DEFAULT '',
  external_message_id TEXT NOT NULL DEFAULT '',
  reply_to_external_id TEXT NOT NULL DEFAULT '',
  processed_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_group_messages_unprocessed ON group_messages(processed_at);

-- Metadata-only intake for WhatsApp documents. Media bytes, URLs and encryption
-- keys are deliberately excluded. Incoming rows have unresolved review items;
-- own posted documents are provenance only and have no group_messages row.
CREATE TABLE IF NOT EXISTS group_documents (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  message_id INTEGER UNIQUE REFERENCES group_messages(id),
  group_jid TEXT NOT NULL,
  document_key TEXT NOT NULL,
  external_message_id TEXT NOT NULL DEFAULT '',
  participant TEXT NOT NULL DEFAULT '',
  from_me INTEGER NOT NULL DEFAULT 0 CHECK(from_me IN (0,1)),
  received_at TEXT NOT NULL,
  timestamp_source TEXT NOT NULL,
  reply_to_external_id TEXT NOT NULL DEFAULT '',
  filename TEXT NOT NULL DEFAULT '',
  mimetype TEXT NOT NULL DEFAULT '',
  declared_size_bytes TEXT NOT NULL DEFAULT '',
  declared_sha256 TEXT NOT NULL DEFAULT '',
  caption TEXT NOT NULL DEFAULT '',
  captured_at TEXT NOT NULL,
  UNIQUE(group_jid,document_key)
);

-- Append-only audit trail of automated actions, so a week of them can be reviewed for misfires.
CREATE TABLE IF NOT EXISTS group_update_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  message_id INTEGER NOT NULL REFERENCES group_messages(id),
  classification TEXT NOT NULL CHECK (classification IN ('NEW_ORDER','CUSTOMER_UPDATE','NOTE','UNCLEAR')),
  matched_customer_id TEXT,
  matched_order_id TEXT,
  action_taken TEXT NOT NULL DEFAULT '',
  escalated INTEGER NOT NULL DEFAULT 0,
  escalation_reason TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT '',
  resolved_at TEXT                    -- set when a human clears the review item
);
CREATE INDEX IF NOT EXISTS idx_group_update_log_message ON group_update_log(message_id);

-- Append-only record of operator-approved corrections to automated actions.
CREATE TABLE IF NOT EXISTS group_corrections (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  message_id INTEGER REFERENCES group_messages(id),
  correction_type TEXT NOT NULL,
  target_id TEXT NOT NULL DEFAULT '',
  before_json TEXT NOT NULL DEFAULT '',
  after_json TEXT NOT NULL DEFAULT '',
  reason TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT ''
);

-- Human-reviewed operations. Audit rows are immutable after their transaction;
-- retry keys may alias one operation, and source items cannot be applied twice.
CREATE TABLE IF NOT EXISTS assisted_operations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL CHECK(kind IN ('NEW_ORDER','REPLACEMENT','CANCEL_ORDER','DATE_HOLD','REVOKE_HOLD')),
  source_ref TEXT NOT NULL,
  source_text TEXT NOT NULL,
  reason TEXT NOT NULL,
  reviewer TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  intent_fingerprint TEXT NOT NULL,
  preview_token TEXT NOT NULL,
  request_key TEXT NOT NULL,
  target_id TEXT NOT NULL,
  before_json TEXT NOT NULL,
  after_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE(source_ref,kind)
);
CREATE TABLE IF NOT EXISTS assisted_operation_requests (
  request_key TEXT PRIMARY KEY,
  operation_id INTEGER NOT NULL REFERENCES assisted_operations(id),
  intent_fingerprint TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS assisted_order_details (
  order_id TEXT PRIMARY KEY REFERENCES one_time_orders(id),
  operation_id INTEGER NOT NULL UNIQUE REFERENCES assisted_operations(id),
  charge_mode TEXT NOT NULL CHECK(charge_mode IN ('CHARGE','NO_CHARGE')),
  amount_paise INTEGER NOT NULL CHECK(amount_paise>=0),
  original_order_id TEXT REFERENCES one_time_orders(id),
  original_delivery_id INTEGER REFERENCES deliveries(id),
  pickup_instructions TEXT NOT NULL DEFAULT '',
  CHECK(original_order_id IS NULL OR original_delivery_id IS NULL)
);
CREATE TABLE IF NOT EXISTS assisted_order_cancellations (
  order_id TEXT PRIMARY KEY REFERENCES one_time_orders(id),
  operation_id INTEGER NOT NULL UNIQUE REFERENCES assisted_operations(id),
  cancelled_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS assisted_date_holds (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  subscription_id INTEGER NOT NULL REFERENCES subscriptions(id),
  start_date TEXT NOT NULL,
  end_date TEXT NOT NULL,
  operation_id INTEGER NOT NULL UNIQUE REFERENCES assisted_operations(id),
  revoked_by_operation_id INTEGER REFERENCES assisted_operations(id),
  revoked_effective_date TEXT NOT NULL DEFAULT '',
  CHECK(start_date<=end_date)
);
CREATE INDEX IF NOT EXISTS idx_assisted_holds_subscription ON assisted_date_holds(subscription_id,start_date,end_date);
`;

/** Additive migrations for databases created before a column existed. */
const MIGRATIONS = [
  `ALTER TABLE assisted_date_holds ADD COLUMN revoked_effective_date TEXT NOT NULL DEFAULT ''`,
  `ALTER TABLE flowers ADD COLUMN class TEXT NOT NULL DEFAULT 'SEASONAL'`,
  `ALTER TABLE group_messages ADD COLUMN external_message_id TEXT NOT NULL DEFAULT ''`,
  `ALTER TABLE group_messages ADD COLUMN reply_to_external_id TEXT NOT NULL DEFAULT ''`,
  `ALTER TABLE group_update_log ADD COLUMN resolved_at TEXT`,
  `ALTER TABLE group_update_log ADD COLUMN escalation_reason TEXT NOT NULL DEFAULT ''`,
  `ALTER TABLE one_time_orders ADD COLUMN delivery_date TEXT NOT NULL DEFAULT ''`,
  // Must run after the column above exists, so it can't live in SCHEMA.
  `CREATE INDEX IF NOT EXISTS idx_one_time_delivery_date ON one_time_orders(delivery_date)`
];

export function openDb(filePath: string, options: { dataMigrations?: boolean } = {}): Database.Database {
  if (filePath !== ':memory:') fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const db = new Database(filePath);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.exec(SCHEMA);
  for (const migration of MIGRATIONS) {
    try {
      db.exec(migration);
    } catch {
      // Already applied (SQLite has no ADD COLUMN IF NOT EXISTS).
    }
  }
  // Snapshot workbenches can add missing tables/columns without historical row rewrites.
  if (options.dataMigrations !== false) runVersionedMigrations(db);
  return db;
}

/**
 * Data migrations that must run exactly once, tracked in PRAGMA user_version.
 * Index i brings the database to version i + 1.
 */
const VERSIONED_MIGRATIONS = [
  // Reserve the old version number without guessing any booking dates.
  // Dated group orders are identified explicitly when we build the sheet.
  'SELECT 1'
];

function runVersionedMigrations(db: Database.Database): void {
  const version = db.pragma('user_version', { simple: true }) as number;
  for (let i = version; i < VERSIONED_MIGRATIONS.length; i++) {
    db.transaction(() => {
      db.exec(VERSIONED_MIGRATIONS[i]);
      db.pragma(`user_version = ${i + 1}`);
    })();
  }
}

export type BusinessDb = Database.Database;

/** Each customer's restricted flowers as one display string, e.g. "GULDAWARI n BOP". */
export function restrictionsByCustomer(db: BusinessDb): Map<string, string> {
  const rows = db.prepare(`SELECT customer_id, flower FROM restrictions ORDER BY customer_id, flower`)
    .all() as Array<{ customer_id: string; flower: string }>;
  const flowersByCustomer = new Map<string, string[]>();
  for (const row of rows) {
    const flowers = flowersByCustomer.get(row.customer_id) ?? [];
    flowers.push(row.flower);
    flowersByCustomer.set(row.customer_id, flowers);
  }
  return new Map([...flowersByCustomer].map(([customerId, flowers]): [string, string] => [customerId, flowers.join(' n ')]));
}
