export const SCHEMA_VERSION = "001_init" as const;

export const TABLE_NAMES = {
  customers: "customers",
  restaurants: "restaurants",
  counters: "counters",
  billSeries: "bill_series",
  bills: "bills",
  outboxEvents: "outbox_events",
} as const;

export type DatabaseDialect = "postgres" | "sqlite";

export interface MigrationDescriptor {
  id: string;
  dialect: DatabaseDialect;
  relativePath: string;
}

export const MIGRATIONS: readonly MigrationDescriptor[] = [
  { id: "001_init", dialect: "postgres", relativePath: "sql/postgres/001_init.sql" },
  { id: "001_init", dialect: "sqlite", relativePath: "sql/sqlite/001_init.sql" },
];
