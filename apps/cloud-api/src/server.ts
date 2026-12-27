import Fastify, { type FastifyInstance } from "fastify";
import {
  DEFAULT_BRAND_CONFIG,
  importSeedPack,
  resolveTenantRoutes,
  validateTenantSlug,
  type OrderCartItem,
  type OrderType,
  type PaymentTender,
  type ThermalPaperWidth,
} from "@yam/domain-core";
import { InMemoryPosStore } from "./store.js";
import { PlatformSqliteDb, type PlatformAdminRecord } from "./platform-db.js";
import { registerSuperAdminRoutes } from "./super-admin.js";
import { registerAggregatorRoutes } from "./aggregators.js";
import { registerAnfRoutes } from "./anf-industries.js";

export function buildApp(): FastifyInstance {
  const app = Fastify({ logger: false, bodyLimit: 10 * 1024 * 1024 });
  const store = new InMemoryPosStore();
  const platformDb = new PlatformSqliteDb();
  registerSuperAdminRoutes(app, store);
  registerAggregatorRoutes(app);
  registerAnfRoutes(app);

  // Simple CORS headers for local Vite dev server in Phase 2
  app.addHook("onRequest", async (request, reply) => {
    reply.header("Access-Control-Allow-Origin", "*");
    reply.header("Access-Control-Allow-Methods", "GET,POST,PUT,DELETE,OPTIONS");
    reply.header("Access-Control-Allow-Headers", "Content-Type,Authorization");
    if (request.method === "OPTIONS") {
      return reply.code(204).send();
    }
  });

  app.get("/health", async () => ({
    status: "ok",
    brand: DEFAULT_BRAND_CONFIG.brandKey,
    timestamp: new Date().toISOString(),
  }));

  // --- Persistent Multi-Device Platform & Workspace Sync (SQLite) ---
  app.get("/api/platform", async () => ({
    platformAdmin: platformDb.getPlatformAdmin(),
    restaurants: platformDb.getAllRestaurants(),
  }));

  app.put<{ Body: { platformAdmin: PlatformAdminRecord | null } }>(
    "/api/platform/admin",
    async (request) => {
      platformDb.setPlatformAdmin(request.body.platformAdmin ?? null);
      return { ok: true };
    },
  );

  app.get<{ Params: { slug: string } }>("/pos/:slug/api/workspace", async (request, reply) => {
    const rec = platformDb.getRestaurant(request.params.slug);
    if (!rec) {
      return reply.code(404).send({
        error: `Restaurant "${request.params.slug}" not found`,
        platformAdmin: platformDb.getPlatformAdmin(),
      });
    }
    return {
      workspace: rec.workspace,
      platformAdmin: platformDb.getPlatformAdmin(),
      updatedAt: rec.updatedAt,
    };
  });

  app.put<{ Params: { slug: string }; Body: { workspace: unknown } }>(
    "/pos/:slug/api/workspace",
    async (request) => {
      const updatedAt = platformDb.upsertRestaurant(request.params.slug, request.body.workspace);
      return { ok: true, updatedAt };
    },
  );

  app.delete<{ Params: { slug: string } }>("/pos/:slug/api/workspace", async (request) => {
    platformDb.deleteRestaurant(request.params.slug);
    return { ok: true };
  });

  // Path-based tenant route: /pos/:slug/config
  app.get<{ Params: { slug: string } }>("/pos/:slug/config", async (request, reply) => {
    const { slug } = request.params;
    const check = validateTenantSlug(slug);
    if (!check.valid) {
      return reply.code(400).send({ error: check.reason });
    }
    const routes = resolveTenantRoutes(slug);
    reply.header("X-Tenant-Slug", slug);
    reply.header("X-Cookie-Path", routes.cookiePath);
    return { slug, routes };
  });

  // Full restaurant runtime state (menu, tables, reservations, bills, staff)
  app.get<{ Params: { slug: string } }>("/pos/:slug/api/state", async (request, reply) => {
    const tenant = store.getTenant(request.params.slug);
    if (!tenant) {
      return reply.code(404).send({ error: `Restaurant "${request.params.slug}" not found` });
    }
    return tenant;
  });

  // Add a menu item
  app.post<{
    Params: { slug: string };
    Body: {
      sku: string;
      shortCode?: string;
      name: string;
      categoryId: string;
      dietaryTag?: "VEG" | "NON_VEG" | "EGG" | "VEGAN" | "JAIN";
      kitchenStation?: string;
      taxGroupId?: string;
      prices: Record<string, number>;
    };
  }>("/pos/:slug/api/menu/items", async (request, reply) => {
    const tenant = store.getTenant(request.params.slug);
    if (!tenant) return reply.code(404).send({ error: "Restaurant not found" });
    const item = {
      sku: request.body.sku,
      shortCode: request.body.shortCode,
      name: request.body.name,
      categoryId: request.body.categoryId,
      dietaryTag: request.body.dietaryTag ?? "VEG",
      kitchenStation: request.body.kitchenStation ?? "MAIN",
      taxGroupId: request.body.taxGroupId ?? "GST_5",
      prices: request.body.prices,
    };
    tenant.seedPack.menuItems.push(item);
    return reply.code(201).send(item);
  });

  // Generate station-wise delta KOTs
  app.post<{
    Params: { slug: string };
    Body: {
      items: OrderCartItem[];
      orderType: OrderType;
      tableCode?: string;
      width?: ThermalPaperWidth;
    };
  }>("/pos/:slug/api/orders/kot", async (request, reply) => {
    try {
      return store.createKots(request.params.slug, request.body);
    } catch (err) {
      return reply.code(400).send({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  // Finalize bill & return thermal receipt + UPI payment link
  app.post<{
    Params: { slug: string };
    Body: {
      counterCode: string;
      orderType: OrderType;
      tableCode?: string;
      cashierName: string;
      items: OrderCartItem[];
      billDiscountAmount?: number;
      serviceChargePercent?: number;
      payments: PaymentTender[];
      width?: ThermalPaperWidth;
    };
  }>("/pos/:slug/api/bills/finalize", async (request, reply) => {
    try {
      return store.finalizeBill(request.params.slug, request.body);
    } catch (err) {
      return reply.code(400).send({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  // Void / cancel a finalized bill with mandatory reason (retains bill)
  app.post<{
    Params: { slug: string; billId: string };
    Body: { reason: string; voidedBy: string };
  }>("/pos/:slug/api/bills/:billId/void", async (request, reply) => {
    try {
      return store.voidBill(
        request.params.slug,
        request.params.billId,
        request.body.reason,
        request.body.voidedBy,
      );
    } catch (err) {
      return reply.code(400).send({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  // Day-end Z-Report & GST Summary
  app.get<{ Params: { slug: string } }>("/pos/:slug/api/reports/z-report", async (request, reply) => {
    try {
      return store.getZReport(request.params.slug);
    } catch (err) {
      return reply.code(404).send({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  // Bidirectional Delta Sync receiver (idempotent by eventId)
  const receivedSyncEventIds = new Set<string>();
  app.post<{
    Body: {
      restaurantId: string;
      counterId: string;
      events: Array<{
        eventId: string;
        entityType: string;
        entityId: string;
        operation: string;
        payload: Record<string, unknown>;
        createdAt: string;
      }>;
    };
  }>("/api/sync/push", async (request) => {
    const acceptedIds: string[] = [];
    const duplicateIds: string[] = [];
    for (const ev of request.body.events ?? []) {
      if (receivedSyncEventIds.has(ev.eventId)) {
        duplicateIds.push(ev.eventId);
      } else {
        receivedSyncEventIds.add(ev.eventId);
        acceptedIds.push(ev.eventId);
      }
    }
    return {
      ok: true,
      acceptedCount: acceptedIds.length,
      duplicateCount: duplicateIds.length,
      acceptedIds,
      serverTime: new Date().toISOString(),
    };
  });

  // Super-Admin Seed Pack validation endpoint
  app.post("/api/seed-pack/validate", async (request, reply) => {
    const result = importSeedPack(request.body);
    if (!result.ok) {
      return reply.code(422).send({ valid: false, errors: result.errors });
    }
    return {
      valid: true,
      slug: result.pack.restaurant.slug,
      counters: result.pack.counters.length,
      menuItems: result.pack.menuItems.length,
    };
  });

  return app;
}

const isDirectRun =
  import.meta.url === `file://${process.argv[1]?.replace(/\\/g, "/")}` ||
  process.env.pm_id !== undefined;

if (!process.env.VITEST && isDirectRun) {
  const port = Number(process.env.PORT ?? 4000);
  const app = buildApp();
  // Bind to loopback by default: Caddy/Nginx is the only public entry point (proxies to 127.0.0.1:PORT)
  const host = process.env.HOST ?? "127.0.0.1";
  app
    .listen({ port, host })
    .then(() => {
      console.log(`YAM Cloud API listening on http://${host}:${port}`);
    })
    .catch((err) => {
      console.error("Failed to start YAM Cloud API:", err);
      process.exit(1);
    });
}
