export type AggregatorChannel = "SWIGGY" | "ZOMATO" | "ONDC" | "OWN_WEB";

/**
 * Mirrors Zomato's documented POS integration order lifecycle so both
 * Middleware Bridge and Direct Partner adapters plug in without UI changes.
 */
export type AggregatorOrderStatus =
  | "RELAYED"
  | "CONFIRMED"
  | "REJECTED"
  | "READY"
  | "RIDER_ASSIGNED"
  | "PICKED_UP"
  | "DELIVERED";

export interface AggregatorOrderItem {
  sku: string;
  name: string;
  quantity: number;
  unitPrice: number;
  notes?: string;
}

export interface AggregatorOrder {
  id: string;
  externalOrderId: string;
  restaurantSlug: string;
  channel: AggregatorChannel;
  status: AggregatorOrderStatus;
  customerName: string;
  customerPhone?: string;
  items: AggregatorOrderItem[];
  subtotal: number;
  packagingCharge: number;
  taxAmount: number;
  grandTotal: number;
  commissionPercent: number;
  receivedAt: string;
  autoAccepted: boolean;
  riderName?: string;
  codAmount?: number;
}

export interface ChannelAutoAcceptRule {
  channel: AggregatorChannel;
  enabled: boolean;
  maxOrderValue?: number;
}

export interface StockToggleState {
  sku: string;
  inStock: boolean;
  autoRestoreAt?: string;
  updatedAt: string;
}

export interface AggregatorAdapter {
  readonly adapterName: string;
  readonly mode: "MIDDLEWARE_BRIDGE" | "DIRECT_PARTNER";
  normalizeIncomingWebhook(payload: Record<string, unknown>): Omit<AggregatorOrder, "id" | "status" | "autoAccepted">;
}

const ALLOWED_TRANSITIONS: Record<AggregatorOrderStatus, AggregatorOrderStatus[]> = {
  RELAYED: ["CONFIRMED", "REJECTED"],
  CONFIRMED: ["READY", "REJECTED"],
  REJECTED: [],
  READY: ["RIDER_ASSIGNED", "PICKED_UP"],
  RIDER_ASSIGNED: ["PICKED_UP"],
  PICKED_UP: ["DELIVERED"],
  DELIVERED: [],
};

export function canTransitionAggregatorOrder(
  from: AggregatorOrderStatus,
  to: AggregatorOrderStatus,
): boolean {
  return ALLOWED_TRANSITIONS[from].includes(to);
}

export function shouldAutoAcceptOrder(
  order: Pick<AggregatorOrder, "channel" | "grandTotal">,
  rules: ChannelAutoAcceptRule[],
): boolean {
  const rule = rules.find((r) => r.channel === order.channel);
  if (!rule || !rule.enabled) return false;
  if (rule.maxOrderValue !== undefined && order.grandTotal > rule.maxOrderValue) return false;
  return true;
}
