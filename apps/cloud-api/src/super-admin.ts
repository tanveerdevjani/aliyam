import type { FastifyInstance } from "fastify";
import {
  exportBillsToTallyXml,
  importSeedPack,
  PLATFORM_PLANS,
  type PlanCode,
} from "@yam/domain-core";
import { signOfflineLicenseToken } from "@yam/domain-core/server";
import type { InMemoryPosStore } from "./store.js";

interface OfflinePaymentSubmission {
  id: string;
  customerId: string;
  restaurantSlug: string;
  planCode: PlanCode;
  amountInr: number;
  method: "UPI_UTR" | "NEFT" | "CASH" | "CHEQUE";
  referenceNumber: string;
  status: "PENDING" | "APPROVED" | "REJECTED";
  submittedAt: string;
  approvedAt?: string;
  invoiceNumber?: string;
  licenseToken?: string;
}

interface TransientPurgeCommand {
  commandId: string;
  restaurantSlug: string;
  mode: "SINGLE" | "BULK" | "ALL";
  billIds?: string[];
  issuedAt: string;
}

export function registerSuperAdminRoutes(
  app: FastifyInstance,
  store: InMemoryPosStore,
  signingSecret = process.env.LICENSE_SIGNING_SECRET ?? "yam-dev-license-secret",
): void {
  const offlinePayments = new Map<string, OfflinePaymentSubmission>();
  const transientPurgeQueue = new Map<string, TransientPurgeCommand[]>();
  let invoiceSeq = 1;

  app.get("/super-admin/api/plans", async () => ({
    plans: Object.values(PLATFORM_PLANS),
  }));

  // Provision a new restaurant tenant from a validated .pospack.json Seed Pack
  app.post("/super-admin/api/tenants/provision", async (request, reply) => {
    const parsed = importSeedPack(request.body);
    if (!parsed.ok) {
      return reply.code(422).send({ ok: false, errors: parsed.errors });
    }
    const state = store.seedTenant(parsed.pack);
    return reply.code(201).send({
      ok: true,
      slug: state.seedPack.restaurant.slug,
      counters: state.seedPack.counters.length,
      menuItems: state.seedPack.menuItems.length,
    });
  });

  // Submit offline payment (UPI UTR / NEFT / Cash / Cheque)
  app.post<{
    Body: {
      customerId: string;
      restaurantSlug: string;
      planCode: PlanCode;
      amountInr: number;
      method: "UPI_UTR" | "NEFT" | "CASH" | "CHEQUE";
      referenceNumber: string;
    };
  }>("/super-admin/api/offline-payments", async (request, reply) => {
    const id = `pay-${Date.now()}-${offlinePayments.size + 1}`;
    const record: OfflinePaymentSubmission = {
      id,
      ...request.body,
      status: "PENDING",
      submittedAt: new Date().toISOString(),
    };
    offlinePayments.set(id, record);
    return reply.code(201).send(record);
  });

  // Approve offline payment -> generate SaaS GST invoice + signed offline license token
  app.post<{ Params: { id: string }; Body: { validityDays?: number } }>(
    "/super-admin/api/offline-payments/:id/approve",
    async (request, reply) => {
      const record = offlinePayments.get(request.params.id);
      if (!record) return reply.code(404).send({ error: "Payment submission not found" });
      if (record.status === "APPROVED") return record;

      const now = new Date();
      const days = request.body?.validityDays ?? 365;
      const expiresAt = new Date(now.getTime() + days * 86_400_000).toISOString();
      const invoiceNumber = `YAM-SAAS-${String(invoiceSeq++).padStart(5, "0")}`;

      const licenseToken = signOfflineLicenseToken(
        {
          licenseId: `lic-${record.id}`,
          customerId: record.customerId,
          restaurantSlug: record.restaurantSlug,
          planCode: record.planCode,
          issuedAt: now.toISOString(),
          expiresAt,
        },
        signingSecret,
      );

      record.status = "APPROVED";
      record.approvedAt = now.toISOString();
      record.invoiceNumber = invoiceNumber;
      record.licenseToken = licenseToken;
      return record;
    },
  );

  // Super-Admin Hard Purge: Dry-Run Preview (writes nothing)
  app.post<{
    Body: {
      restaurantSlug: string;
      mode: "SINGLE" | "BULK" | "ALL";
      billIds?: string[];
    };
  }>("/super-admin/api/purge/preview", async (request, reply) => {
    const tenant = store.getTenant(request.body.restaurantSlug);
    if (!tenant) return reply.code(404).send({ error: "Restaurant not found" });

    const retentionYears = tenant.seedPack.restaurant.billRetentionYears ?? 6;
    const cutoffMs = Date.now() - retentionYears * 365 * 86_400_000;

    const matched =
      request.body.mode === "ALL"
        ? tenant.bills
        : tenant.bills.filter((b) => (request.body.billIds ?? []).includes(b.id));

    const withinRetentionCount = matched.filter((b) => Date.parse(b.issuedAt) > cutoffMs).length;

    return {
      restaurantSlug: request.body.restaurantSlug,
      mode: request.body.mode,
      matchedCount: matched.length,
      withinRetentionCount,
      retentionYears,
      warning:
        withinRetentionCount > 0
          ? `${withinRetentionCount} bill(s) are still within the ${retentionYears}-year retention window.`
          : undefined,
    };
  });

  // Super-Admin Hard Purge: Irreversible Execution (NO TRACE retained, per Section 3C)
  app.post<{
    Body: {
      restaurantSlug: string;
      mode: "SINGLE" | "BULK" | "ALL";
      billIds?: string[];
      reAuthConfirmed: boolean;
      confirmText?: string;
    };
  }>("/super-admin/api/purge/execute", async (request, reply) => {
    const { restaurantSlug, mode, billIds, reAuthConfirmed, confirmText } = request.body;
    if (!reAuthConfirmed) {
      return reply.code(403).send({ error: "Fresh super-admin re-authentication is required." });
    }
    if (mode === "ALL" && confirmText !== restaurantSlug) {
      return reply
        .code(400)
        .send({ error: `Type exact restaurant slug "${restaurantSlug}" to confirm ALL purge.` });
    }

    const tenant = store.getTenant(restaurantSlug);
    if (!tenant) return reply.code(404).send({ error: "Restaurant not found" });

    const beforeCount = tenant.bills.length;
    if (mode === "ALL") {
      tenant.bills.length = 0;
    } else {
      const idSet = new Set(billIds ?? []);
      tenant.bills = tenant.bills.filter((b) => !idSet.has(b.id));
    }
    const purgedCount = beforeCount - tenant.bills.length;

    // Queue transient purge command for synced Local PCs (deleted once acknowledged)
    const queue = transientPurgeQueue.get(restaurantSlug) ?? [];
    queue.push({
      commandId: `purge-${Date.now()}`,
      restaurantSlug,
      mode,
      billIds: mode === "ALL" ? undefined : billIds,
      issuedAt: new Date().toISOString(),
    });
    transientPurgeQueue.set(restaurantSlug, queue);

    return { purged: true, purgedCount };
  });

  // TallyPrime Sales Voucher XML export (excludes voided bills)
  app.get<{ Params: { slug: string } }>("/pos/:slug/api/reports/tally.xml", async (request, reply) => {
    const tenant = store.getTenant(request.params.slug);
    if (!tenant) return reply.code(404).send({ error: "Restaurant not found" });
    const xml = exportBillsToTallyXml(tenant.bills, tenant.seedPack.restaurant.name);
    reply.header("Content-Type", "application/xml; charset=utf-8");
    return xml;
  });
}
