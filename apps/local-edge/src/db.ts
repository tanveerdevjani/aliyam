import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import type { DatabaseSync } from "node:sqlite";

const require = createRequire(import.meta.url);
const { DatabaseSync: SqliteDatabaseSync } = require("node:sqlite") as typeof import("node:sqlite");
import {
  evaluateOfflineQueueHealth,
  type CustomerSeedPack,
  type FinalizedBill,
  type OfflineQueueHealth,
  type OutboxEvent,
} from "@yam/domain-core";

export class LocalSqliteStore {
  public readonly dbPath: string;
  public readonly db: DatabaseSync;

  constructor(dbPath: string, schemaSqlPath?: string) {
    this.dbPath = dbPath;
    if (dbPath !== ":memory:") {
      fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    }
    this.db = new SqliteDatabaseSync(dbPath);
    const sqlPath =
      schemaSqlPath ??
      path.resolve(
        path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1")),
        "../../../packages/database-schema/sql/sqlite/001_init.sql",
      );
    const schemaSql = fs.readFileSync(sqlPath, "utf8");
    this.db.exec(schemaSql);
  }

  seedFromPack(customerId: string, customerName: string, pack: CustomerSeedPack): void {
    this.db
      .prepare(
        `INSERT OR IGNORE INTO customers (id, legal_name, owner_email, owner_phone, plan_code, status)
         VALUES (?, ?, ?, ?, 'FREE_LOCAL', 'ACTIVE')`,
      )
      .run(customerId, customerName, `${pack.restaurant.slug}@local.pos`, "0000000000");

    this.db
      .prepare(
        `INSERT OR REPLACE INTO restaurants
          (id, customer_id, slug, name, city, country_code, deployment_mode, bill_retention_years, tax_profile_json, config_json)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        pack.restaurant.slug,
        customerId,
        pack.restaurant.slug,
        pack.restaurant.name,
        pack.restaurant.city,
        pack.restaurant.countryCode,
        pack.restaurant.deploymentMode,
        pack.restaurant.billRetentionYears ?? 6,
        JSON.stringify(pack.taxProfile),
        JSON.stringify({
          receiptHeader: pack.restaurant.receiptHeader,
          receiptFooter: pack.restaurant.receiptFooter,
        }),
      );

    const insertCounter = this.db.prepare(
      `INSERT OR REPLACE INTO counters
        (id, customer_id, restaurant_id, code, name, is_lan_hub, bill_series_prefix, active)
       VALUES (?, ?, ?, ?, ?, ?, ?, 1)`,
    );
    for (const c of pack.counters) {
      insertCounter.run(
        `${pack.restaurant.slug}-${c.code}`,
        customerId,
        pack.restaurant.slug,
        c.code,
        c.name,
        c.isLanHub ? 1 : 0,
        c.billSeriesPrefix,
      );
    }
  }

  /**
   * Persists a finalized bill AND its sync outbox event atomically inside one SQLite transaction.
   */
  saveBillWithOutbox(bill: FinalizedBill): OutboxEvent {
    const eventId = `ev-${bill.id}`;
    const createdAt = bill.issuedAt;
    const outbox: OutboxEvent = {
      eventId,
      customerId: bill.customerId,
      restaurantId: bill.restaurantId,
      counterId: bill.counterId,
      entityType: "BILL",
      entityId: bill.id,
      operation: "UPSERT",
      payload: bill as unknown as Record<string, unknown>,
      createdAt,
    };

    this.db.exec("BEGIN");
    try {
      this.db
        .prepare(
          `INSERT INTO bills
            (id, customer_id, restaurant_id, counter_id, bill_number, document_type, status,
             currency_code, subtotal, total_discount, taxable_value, service_charge, total_tax,
             round_off, grand_total, payload_json, issued_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          bill.id,
          bill.customerId,
          bill.restaurantId,
          `${bill.restaurantId}-${bill.counterId}`,
          bill.billNumber,
          bill.documentType,
          bill.status,
          bill.calculation.currencyCode,
          bill.calculation.subtotal,
          bill.calculation.totalDiscount,
          bill.calculation.taxableValue,
          bill.calculation.serviceCharge,
          bill.calculation.totalTax,
          bill.calculation.roundOff,
          bill.calculation.grandTotal,
          JSON.stringify(bill),
          bill.issuedAt,
        );

      this.db
        .prepare(
          `INSERT INTO outbox_events
            (event_id, customer_id, restaurant_id, counter_id, entity_type, entity_id, operation, payload_json, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          outbox.eventId,
          outbox.customerId,
          outbox.restaurantId,
          outbox.counterId,
          outbox.entityType,
          outbox.entityId,
          outbox.operation,
          JSON.stringify(outbox.payload),
          outbox.createdAt,
        );

      this.db.exec("COMMIT");
    } catch (err) {
      this.db.exec("ROLLBACK");
      throw err;
    }

    return outbox;
  }

  getUnsyncedEvents(restaurantId: string, limit = 100): OutboxEvent[] {
    const rows = this.db
      .prepare(
        `SELECT event_id, customer_id, restaurant_id, counter_id, entity_type, entity_id, operation, payload_json, created_at
         FROM outbox_events
         WHERE restaurant_id = ? AND synced_at IS NULL
         ORDER BY created_at ASC
         LIMIT ?`,
      )
      .all(restaurantId, limit) as Array<Record<string, string>>;

    return rows.map((r) => ({
      eventId: r.event_id,
      customerId: r.customer_id,
      restaurantId: r.restaurant_id,
      counterId: r.counter_id,
      entityType: r.entity_type as OutboxEvent["entityType"],
      entityId: r.entity_id,
      operation: r.operation as OutboxEvent["operation"],
      payload: JSON.parse(r.payload_json),
      createdAt: r.created_at,
    }));
  }

  markEventsSynced(eventIds: string[], syncedAtIso = new Date().toISOString()): void {
    if (eventIds.length === 0) return;
    const stmt = this.db.prepare(`UPDATE outbox_events SET synced_at = ? WHERE event_id = ?`);
    this.db.exec("BEGIN");
    try {
      for (const id of eventIds) {
        stmt.run(syncedAtIso, id);
      }
      this.db.exec("COMMIT");
    } catch (err) {
      this.db.exec("ROLLBACK");
      throw err;
    }
  }

  getQueueHealth(restaurantId: string, now?: Date): OfflineQueueHealth {
    const rows = this.db
      .prepare(
        `SELECT created_at FROM outbox_events WHERE restaurant_id = ? AND synced_at IS NULL`,
      )
      .all(restaurantId) as Array<{ created_at: string }>;
    return evaluateOfflineQueueHealth(
      rows.map((r) => r.created_at),
      now,
    );
  }

  close(): void {
    this.db.close();
  }
}
