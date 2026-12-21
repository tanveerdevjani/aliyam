import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  buildEscPosPayload,
  calculateBill,
  createIndiaGstRegularPreset,
  ESCPOS,
  SEED_PACK_SCHEMA_VERSION,
  type CustomerSeedPack,
  type FinalizedBill,
} from "@yam/domain-core";
import { createRotatingSqliteBackup } from "./backup.js";
import { LocalSqliteStore } from "./db.js";
import { syncPendingOutboxToCloud } from "./sync.js";

const tempDirs: string[] = [];

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "yam-local-edge-"));
  tempDirs.push(dir);
  return dir;
}

const SAMPLE_PACK: CustomerSeedPack = {
  schemaVersion: SEED_PACK_SCHEMA_VERSION,
  exportedAt: "2026-12-08T09:00:00.000Z",
  restaurant: {
    slug: "ajwaarestaurant",
    name: "Ajwaa Restaurant - Pune",
    city: "Pune",
    countryCode: "IN",
    deploymentMode: "LOCAL_PC_HYBRID",
    billRetentionYears: 6,
    receiptHeader: ["Pune"],
    receiptFooter: ["Thank you"],
  },
  taxProfile: createIndiaGstRegularPreset({ gstin: "27ABCDE1234F1Z5" }),
  counters: [{ code: "C1", name: "Counter 1", isLanHub: true, billSeriesPrefix: "C1" }],
  areas: [],
  categories: [],
  menuItems: [],
};

describe("Phase 3 Local PC Standalone Runtime (SQLite WAL + Outbox Sync + Backup + ESC/POS)", () => {
  it("persists bills atomically with outbox events, evaluates offline age, rotates backups, and syncs to cloud", async () => {
    const dir = makeTempDir();
    const dbPath = path.join(dir, "pos.sqlite");
    const backupDir = path.join(dir, "backups");
    const store = new LocalSqliteStore(dbPath);
    store.seedFromPack("cust-ajwaa", "Ajwaa Hospitality", SAMPLE_PACK);

    const calc = calculateBill(
      {
        lines: [{ lineId: "1", itemName: "Paneer Tikka", quantity: 1, unitPrice: 240, taxGroupId: "GST_5" }],
      },
      SAMPLE_PACK.taxProfile,
    );

    const bill: FinalizedBill = {
      id: "bill-offline-1",
      customerId: "cust-ajwaa",
      restaurantId: "ajwaarestaurant",
      counterId: "C1",
      billNumber: "C1-I-2627-000001",
      documentType: calc.documentType,
      orderType: "DINE_IN",
      tableCode: "T1",
      status: "FINALIZED",
      issuedAt: "2026-12-06T10:00:00.000Z", // 48 hours ago
      cashierName: "Ravi",
      calculation: calc,
      payments: [{ method: "CASH", amount: calc.grandTotal }],
    };

    store.saveBillWithOutbox(bill);

    // Offline queue age warning check (48h -> WARN_24H)
    const health = store.getQueueHealth("ajwaarestaurant", new Date("2026-12-08T10:00:00.000Z"));
    expect(health.unsyncedCount).toBe(1);
    expect(health.status).toBe("WARN_24H");

    // Rotating local backup check
    const b1 = createRotatingSqliteBackup({ dbPath, backupDir, maxBackups: 1 });
    expect(fs.existsSync(b1.backupFilePath)).toBe(true);

    // Mock cloud sync push
    const syncRes = await syncPendingOutboxToCloud({
      store,
      cloudApiBaseUrl: "http://mock-cloud.local",
      restaurantId: "ajwaarestaurant",
      counterId: "C1",
      fetchImpl: (async () =>
        new Response(
          JSON.stringify({ acceptedIds: ["ev-bill-offline-1"], acceptedCount: 1, duplicateCount: 0 }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        )) as typeof fetch,
    });
    expect(syncRes.pushedCount).toBe(1);
    expect(syncRes.acceptedCount).toBe(1);

    const afterHealth = store.getQueueHealth("ajwaarestaurant");
    expect(afterHealth.unsyncedCount).toBe(0);
    expect(afterHealth.status).toBe("OK");

    store.close();
  });

  it("builds raw ESC/POS payload with paper cut and RJ11 cash drawer kick bytes", () => {
    const buf = buildEscPosPayload("TEST RECEIPT", { cutPaper: true, openCashDrawer: true });
    expect(buf[0]).toBe(ESCPOS.INIT[0]);
    expect(buf[1]).toBe(ESCPOS.INIT[1]);
    // Ends with CASH_DRAWER_KICK (0x1B 0x70 0x00 0x19 0xFA)
    expect(Array.from(buf.slice(-5))).toEqual([0x1b, 0x70, 0x00, 0x19, 0xfa]);
  });
});
