-- YAM POS Local PC Schema (SQLite 3, WAL mode + secure_delete)
-- Exact structural parity with PostgreSQL cloud schema.

PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;
PRAGMA secure_delete = ON;

CREATE TABLE IF NOT EXISTS customers (
  id TEXT PRIMARY KEY,
  legal_name TEXT NOT NULL,
  owner_email TEXT NOT NULL UNIQUE,
  owner_phone TEXT NOT NULL,
  plan_code TEXT NOT NULL DEFAULT 'FREE_LOCAL',
  status TEXT NOT NULL DEFAULT 'ACTIVE',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS restaurants (
  id TEXT PRIMARY KEY,
  customer_id TEXT NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  city TEXT NOT NULL,
  country_code TEXT NOT NULL DEFAULT 'IN',
  deployment_mode TEXT NOT NULL DEFAULT 'LOCAL_PC_STANDALONE',
  custom_domain TEXT UNIQUE,
  bill_retention_years INTEGER NOT NULL DEFAULT 6,
  tax_profile_json TEXT NOT NULL,
  config_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_restaurants_customer ON restaurants(customer_id);

CREATE TABLE IF NOT EXISTS counters (
  id TEXT PRIMARY KEY,
  customer_id TEXT NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  restaurant_id TEXT NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
  code TEXT NOT NULL,
  name TEXT NOT NULL,
  is_lan_hub INTEGER NOT NULL DEFAULT 0,
  bill_series_prefix TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1,
  UNIQUE (restaurant_id, code)
);

CREATE TABLE IF NOT EXISTS bill_series (
  id TEXT PRIMARY KEY,
  customer_id TEXT NOT NULL,
  restaurant_id TEXT NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
  counter_id TEXT NOT NULL REFERENCES counters(id) ON DELETE CASCADE,
  document_type TEXT NOT NULL,
  financial_year_code TEXT NOT NULL,
  next_sequence INTEGER NOT NULL DEFAULT 1,
  UNIQUE (counter_id, document_type, financial_year_code)
);

CREATE TABLE IF NOT EXISTS bills (
  id TEXT PRIMARY KEY,
  customer_id TEXT NOT NULL,
  restaurant_id TEXT NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
  counter_id TEXT NOT NULL REFERENCES counters(id),
  bill_number TEXT NOT NULL,
  document_type TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'FINALIZED',
  void_reason TEXT,
  currency_code TEXT NOT NULL,
  subtotal REAL NOT NULL,
  total_discount REAL NOT NULL DEFAULT 0,
  taxable_value REAL NOT NULL,
  service_charge REAL NOT NULL DEFAULT 0,
  total_tax REAL NOT NULL DEFAULT 0,
  round_off REAL NOT NULL DEFAULT 0,
  grand_total REAL NOT NULL,
  payload_json TEXT NOT NULL,
  issued_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (restaurant_id, bill_number)
);

CREATE INDEX IF NOT EXISTS idx_bills_restaurant_issued ON bills(restaurant_id, issued_at DESC);

CREATE TABLE IF NOT EXISTS outbox_events (
  event_id TEXT PRIMARY KEY,
  customer_id TEXT NOT NULL,
  restaurant_id TEXT NOT NULL,
  counter_id TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  operation TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  synced_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_outbox_unsynced ON outbox_events(restaurant_id, created_at) WHERE synced_at IS NULL;
