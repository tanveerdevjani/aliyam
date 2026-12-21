-- YAM POS Cloud Schema (PostgreSQL 16+)
-- Hierarchy: customers -> restaurants (independent) -> counters
-- Every operational table carries customer_id + restaurant_id for strict tenant isolation.

CREATE TABLE IF NOT EXISTS customers (
  id TEXT PRIMARY KEY,
  legal_name TEXT NOT NULL,
  owner_email TEXT NOT NULL UNIQUE,
  owner_phone TEXT NOT NULL,
  plan_code TEXT NOT NULL DEFAULT 'FREE_LOCAL',
  status TEXT NOT NULL DEFAULT 'ACTIVE',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS restaurants (
  id TEXT PRIMARY KEY,
  customer_id TEXT NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  city TEXT NOT NULL,
  country_code CHAR(2) NOT NULL DEFAULT 'IN',
  deployment_mode TEXT NOT NULL DEFAULT 'LOCAL_PC_HYBRID',
  custom_domain TEXT UNIQUE,
  bill_retention_years INTEGER NOT NULL DEFAULT 6,
  tax_profile_json JSONB NOT NULL,
  config_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_restaurants_customer ON restaurants(customer_id);

CREATE TABLE IF NOT EXISTS counters (
  id TEXT PRIMARY KEY,
  customer_id TEXT NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  restaurant_id TEXT NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
  code TEXT NOT NULL,
  name TEXT NOT NULL,
  is_lan_hub BOOLEAN NOT NULL DEFAULT FALSE,
  bill_series_prefix TEXT NOT NULL,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  UNIQUE (restaurant_id, code)
);

CREATE TABLE IF NOT EXISTS bill_series (
  id TEXT PRIMARY KEY,
  customer_id TEXT NOT NULL,
  restaurant_id TEXT NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
  counter_id TEXT NOT NULL REFERENCES counters(id) ON DELETE CASCADE,
  document_type TEXT NOT NULL, -- TAX_INVOICE | BILL_OF_SUPPLY | RECEIPT
  financial_year_code TEXT NOT NULL, -- e.g. 2627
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
  status TEXT NOT NULL DEFAULT 'FINALIZED', -- FINALIZED | VOIDED
  void_reason TEXT,
  currency_code CHAR(3) NOT NULL,
  subtotal NUMERIC(12, 3) NOT NULL,
  total_discount NUMERIC(12, 3) NOT NULL DEFAULT 0,
  taxable_value NUMERIC(12, 3) NOT NULL,
  service_charge NUMERIC(12, 3) NOT NULL DEFAULT 0,
  total_tax NUMERIC(12, 3) NOT NULL DEFAULT 0,
  round_off NUMERIC(12, 3) NOT NULL DEFAULT 0,
  grand_total NUMERIC(12, 3) NOT NULL,
  payload_json JSONB NOT NULL,
  issued_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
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
  payload_json JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  synced_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_outbox_unsynced ON outbox_events(restaurant_id, created_at) WHERE synced_at IS NULL;
