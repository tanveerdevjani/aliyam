import fs from "node:fs";
import path from "node:path";
import type { FastifyInstance } from "fastify";
import {
  canTransitionAggregatorOrder,
  reconcileAggregatorPayouts,
  shouldAutoAcceptOrder,
  type AggregatorChannel,
  type AggregatorOrder,
  type AggregatorOrderStatus,
  type ChannelAutoAcceptRule,
  type PayoutSettlementEntry,
  type StockToggleState,
} from "@yam/domain-core";
import {
  buildUrbanPiperCataloguePayload,
  parseUrbanPiperOrderWebhook,
  pushBulkMenuToUrbanPiper,
  toggleUrbanPiperItemStock,
  updateUrbanPiperOrderStatus,
  type BulkMenuCategoryInput,
  type BulkMenuItemInput,
  type UrbanPiperCredentials,
} from "./urbanpiper.js";

interface DeliveryRider {
  id: string;
  name: string;
  phone: string;
  active: boolean;
  codFloatInHand: number;
}

export interface LiveOrderRecord extends AggregatorOrder {
  instructions?: string;
  rejectionReason?: string;
  urbanPiperOrderId?: string;
}

export function registerAggregatorRoutes(app: FastifyInstance): void {
  const dataDir = process.env.YAM_DATA_DIR;
  const ordersFile = dataDir ? path.join(dataDir, "live-orders.json") : null;

  const ordersBySlug = new Map<string, LiveOrderRecord[]>();
  const externalIdIndex = new Map<string, LiveOrderRecord>();
  const stockBySlug = new Map<string, Map<string, StockToggleState>>();
  const ridersBySlug = new Map<string, DeliveryRider[]>();

  // Load persisted live orders if YAM_DATA_DIR is configured
  if (ordersFile && fs.existsSync(ordersFile)) {
    try {
      const raw = JSON.parse(fs.readFileSync(ordersFile, "utf8")) as Record<
        string,
        LiveOrderRecord[]
      >;
      for (const [slug, list] of Object.entries(raw)) {
        ordersBySlug.set(slug, list);
        for (const o of list) {
          externalIdIndex.set(`${o.channel}:${o.externalOrderId}`, o);
        }
      }
    } catch {
      // Ignore corrupt file on startup
    }
  }

  function persistOrders(): void {
    if (!ordersFile) return;
    try {
      fs.mkdirSync(path.dirname(ordersFile), { recursive: true });
      const obj: Record<string, LiveOrderRecord[]> = {};
      for (const [slug, list] of ordersBySlug.entries()) {
        obj[slug] = list.slice(0, 500);
      }
      fs.writeFileSync(ordersFile, JSON.stringify(obj, null, 2), "utf8");
    } catch {
      // Non-fatal persistence error
    }
  }

  const defaultRules: ChannelAutoAcceptRule[] = [
    { channel: "SWIGGY", enabled: true, maxOrderValue: 3000 },
    { channel: "ZOMATO", enabled: true, maxOrderValue: 3000 },
    { channel: "ONDC", enabled: true },
  ];

  // 1. Generic Idempotent Aggregator Webhook Gateway
  app.post<{
    Params: { channel: AggregatorChannel };
    Body: {
      restaurantSlug: string;
      externalOrderId: string;
      customerName: string;
      customerPhone?: string;
      instructions?: string;
      items: AggregatorOrder["items"];
      subtotal: number;
      packagingCharge?: number;
      taxAmount?: number;
      grandTotal: number;
      commissionPercent?: number;
      autoAccept?: boolean;
    };
  }>("/webhooks/aggregators/:channel", async (request, reply) => {
    const channel = request.params.channel;
    const dedupeKey = `${channel}:${request.body.externalOrderId}`;
    const existing = externalIdIndex.get(dedupeKey);
    if (existing) {
      return reply.code(200).send({ duplicate: true, order: existing });
    }

    const autoAccepted =
      request.body.autoAccept ??
      shouldAutoAcceptOrder(
        { channel, grandTotal: request.body.grandTotal },
        defaultRules,
      );

    const order: LiveOrderRecord = {
      id: `agg-${Date.now()}-${externalIdIndex.size + 1}`,
      externalOrderId: request.body.externalOrderId,
      restaurantSlug: request.body.restaurantSlug,
      channel,
      status: autoAccepted ? "CONFIRMED" : "RELAYED",
      customerName: request.body.customerName,
      customerPhone: request.body.customerPhone,
      instructions: request.body.instructions,
      items: request.body.items,
      subtotal: request.body.subtotal,
      packagingCharge: request.body.packagingCharge ?? 0,
      taxAmount: request.body.taxAmount ?? 0,
      grandTotal: request.body.grandTotal,
      commissionPercent: request.body.commissionPercent ?? 0,
      receivedAt: new Date().toISOString(),
      autoAccepted,
    };

    externalIdIndex.set(dedupeKey, order);
    const list = ordersBySlug.get(order.restaurantSlug) ?? [];
    list.unshift(order);
    ordersBySlug.set(order.restaurantSlug, list);
    persistOrders();

    return reply.code(201).send({ duplicate: false, order });
  });

  // 2. UrbanPiper Order Relay Webhook (Swiggy + Zomato via UrbanPiper)
  app.post<{
    Params: { slug: string };
    Body: Record<string, unknown>;
  }>("/webhooks/urbanpiper/:slug/order", async (request, reply) => {
    const body = request.body as { order?: { details?: { id?: string | number } } };
    const parsed = parseUrbanPiperOrderWebhook(request.params.slug, body);
    const dedupeKey = `${parsed.channel}:${parsed.externalOrderId}`;
    const existing = externalIdIndex.get(dedupeKey);
    if (existing) {
      return reply.code(200).send({ status: "duplicate", order: existing });
    }

    const urbanPiperOrderId = body?.order?.details?.id
      ? String(body.order.details.id)
      : parsed.externalOrderId;

    const order: LiveOrderRecord = {
      ...parsed,
      id: `up-${Date.now()}-${externalIdIndex.size + 1}`,
      status: "RELAYED",
      autoAccepted: false,
      urbanPiperOrderId,
    };

    externalIdIndex.set(dedupeKey, order);
    const list = ordersBySlug.get(request.params.slug) ?? [];
    list.unshift(order);
    ordersBySlug.set(request.params.slug, list);
    persistOrders();

    return reply.code(201).send({ status: "received", order });
  });

  // 3. UrbanPiper Bulk Menu Upload (pushes entire restaurant menu in one call)
  app.post<{
    Params: { slug: string };
    Body: {
      categories: BulkMenuCategoryInput[];
      menuItems: BulkMenuItemInput[];
      platforms?: Array<"swiggy" | "zomato">;
      flushExisting?: boolean;
      dryRun?: boolean;
      credentials?: UrbanPiperCredentials;
    };
  }>("/pos/:slug/api/urbanpiper/menu-sync", async (request, reply) => {
    const payload = buildUrbanPiperCataloguePayload({
      categories: request.body.categories ?? [],
      menuItems: request.body.menuItems ?? [],
      platforms: request.body.platforms ?? ["swiggy", "zomato"],
      flushExisting: request.body.flushExisting,
    });

    if (request.body.dryRun || !request.body.credentials?.apiKey) {
      return reply.code(200).send({
        ok: true,
        mode: "DRY_RUN",
        summary: {
          categoriesCount: payload.categories.length,
          itemsCount: payload.items.length,
          taxesCount: payload.taxes.length,
        },
        payload,
      });
    }

    try {
      const result = await pushBulkMenuToUrbanPiper(request.body.credentials, payload);
      return reply.code(result.ok ? 200 : 502).send({
        ok: result.ok,
        mode: "LIVE_PUSH",
        urbanPiperStatus: result.status,
        summary: {
          categoriesCount: payload.categories.length,
          itemsCount: payload.items.length,
          taxesCount: payload.taxes.length,
        },
        urbanPiperResponse: result.response,
      });
    } catch (err) {
      return reply.code(502).send({
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });

  // 4. Unified Live Orders Hub
  app.get<{ Params: { slug: string } }>("/pos/:slug/api/live-orders", async (request) => ({
    orders: ordersBySlug.get(request.params.slug) ?? [],
  }));

  // 5. Accept Live Order (+ notify UrbanPiper)
  app.post<{
    Params: { slug: string; orderId: string };
    Body: { credentials?: UrbanPiperCredentials };
  }>("/pos/:slug/api/live-orders/:orderId/accept", async (request, reply) => {
    const list = ordersBySlug.get(request.params.slug) ?? [];
    const order = list.find((o) => o.id === request.params.orderId);
    if (!order) return reply.code(404).send({ error: "Order not found" });

    if (!canTransitionAggregatorOrder(order.status, "CONFIRMED")) {
      return reply.code(400).send({
        error: `Cannot accept order in status ${order.status}`,
      });
    }
    order.status = "CONFIRMED";
    persistOrders();

    let urbanPiperSync: unknown = null;
    if (request.body?.credentials?.apiKey) {
      urbanPiperSync = await updateUrbanPiperOrderStatus(
        request.body.credentials,
        order.urbanPiperOrderId ?? order.externalOrderId,
        "Acknowledged",
        "Accepted by POS",
      );
    }

    return { order, urbanPiperSync };
  });

  // 6. Reject Live Order (+ notify UrbanPiper)
  app.post<{
    Params: { slug: string; orderId: string };
    Body: { reason: string; credentials?: UrbanPiperCredentials };
  }>("/pos/:slug/api/live-orders/:orderId/reject", async (request, reply) => {
    const list = ordersBySlug.get(request.params.slug) ?? [];
    const order = list.find((o) => o.id === request.params.orderId);
    if (!order) return reply.code(404).send({ error: "Order not found" });

    if (!canTransitionAggregatorOrder(order.status, "REJECTED")) {
      return reply.code(400).send({
        error: `Cannot reject order in status ${order.status}`,
      });
    }
    order.status = "REJECTED";
    order.rejectionReason = request.body?.reason || "Rejected by restaurant";
    persistOrders();

    let urbanPiperSync: unknown = null;
    if (request.body?.credentials?.apiKey) {
      urbanPiperSync = await updateUrbanPiperOrderStatus(
        request.body.credentials,
        order.urbanPiperOrderId ?? order.externalOrderId,
        "Cancelled",
        order.rejectionReason,
      );
    }

    return { order, urbanPiperSync };
  });

  // 7. Mark Food Ready (+ notify UrbanPiper)
  app.post<{
    Params: { slug: string; orderId: string };
    Body: { credentials?: UrbanPiperCredentials };
  }>("/pos/:slug/api/live-orders/:orderId/ready", async (request, reply) => {
    const list = ordersBySlug.get(request.params.slug) ?? [];
    const order = list.find((o) => o.id === request.params.orderId);
    if (!order) return reply.code(404).send({ error: "Order not found" });

    if (!canTransitionAggregatorOrder(order.status, "READY")) {
      return reply.code(400).send({
        error: `Cannot mark ready from status ${order.status}`,
      });
    }
    order.status = "READY";
    persistOrders();

    let urbanPiperSync: unknown = null;
    if (request.body?.credentials?.apiKey) {
      urbanPiperSync = await updateUrbanPiperOrderStatus(
        request.body.credentials,
        order.urbanPiperOrderId ?? order.externalOrderId,
        "Food Ready",
        "Food is ready for pickup",
      );
    }

    return { order, urbanPiperSync };
  });

  // Generic Transition Live Order Status
  app.post<{
    Params: { slug: string; orderId: string };
    Body: { nextStatus: AggregatorOrderStatus };
  }>("/pos/:slug/api/live-orders/:orderId/transition", async (request, reply) => {
    const list = ordersBySlug.get(request.params.slug) ?? [];
    const order = list.find((o) => o.id === request.params.orderId);
    if (!order) return reply.code(404).send({ error: "Order not found" });

    if (!canTransitionAggregatorOrder(order.status, request.body.nextStatus)) {
      return reply.code(400).send({
        error: `Invalid transition from ${order.status} to ${request.body.nextStatus}`,
      });
    }
    order.status = request.body.nextStatus;
    persistOrders();
    return order;
  });

  // 1-Click Item Out-of-Stock / Snooze (syncs POS + Swiggy + Zomato via UrbanPiper)
  app.post<{
    Params: { slug: string; sku: string };
    Body: { inStock: boolean; autoRestoreAt?: string; credentials?: UrbanPiperCredentials };
  }>("/pos/:slug/api/menu/:sku/stock", async (request) => {
    let map = stockBySlug.get(request.params.slug);
    if (!map) {
      map = new Map();
      stockBySlug.set(request.params.slug, map);
    }
    const state: StockToggleState = {
      sku: request.params.sku,
      inStock: request.body.inStock,
      autoRestoreAt: request.body.autoRestoreAt,
      updatedAt: new Date().toISOString(),
    };
    map.set(request.params.sku, state);

    let urbanPiperSync: unknown = null;
    if (request.body?.credentials?.apiKey) {
      urbanPiperSync = await toggleUrbanPiperItemStock(
        request.body.credentials,
        [request.params.sku],
        request.body.inStock,
      );
    }

    return { syncedChannels: ["POS", "SWIGGY", "ZOMATO"], state, urbanPiperSync };
  });

  // Own Delivery Executive Management & COD Float Tracking
  app.post<{
    Params: { slug: string };
    Body: { name: string; phone: string };
  }>("/pos/:slug/api/delivery/riders", async (request, reply) => {
    const list = ridersBySlug.get(request.params.slug) ?? [];
    const rider: DeliveryRider = {
      id: `rider-${list.length + 1}`,
      name: request.body.name,
      phone: request.body.phone,
      active: true,
      codFloatInHand: 0,
    };
    list.push(rider);
    ridersBySlug.set(request.params.slug, list);
    return reply.code(201).send(rider);
  });

  // Aggregator Payout & Commission Reconciliation Report
  app.post<{
    Params: { slug: string };
    Body: { settlements: PayoutSettlementEntry[] };
  }>("/pos/:slug/api/reports/aggregator-reconciliation", async (request) => {
    const orders = ordersBySlug.get(request.params.slug) ?? [];
    return reconcileAggregatorPayouts(orders, request.body.settlements ?? []);
  });
}
