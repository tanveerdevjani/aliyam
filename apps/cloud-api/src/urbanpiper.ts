import type { AggregatorChannel, AggregatorOrder } from "@yam/domain-core";

export interface UrbanPiperCredentials {
  environment: "staging" | "production";
  username: string;
  apiKey: string;
  locationRefId: string;
}

export interface BulkMenuCategoryInput {
  id: string;
  name: string;
  sortOrder: number;
}

export interface BulkMenuItemInput {
  sku: string;
  name: string;
  categoryId: string;
  dietaryTag: "VEG" | "NON_VEG" | "EGG" | "VEGAN" | "JAIN";
  kitchenStation?: string;
  taxGroupId?: string;
  isMrp?: boolean;
  description?: string;
  prices: {
    DEFAULT: number;
    SWIGGY?: number;
    ZOMATO?: number;
  };
}

export interface UrbanPiperCataloguePayload {
  flush_categories?: boolean;
  flush_items?: boolean;
  categories: Array<{
    ref_id: string;
    name: string;
    description: string;
    sort_order: number;
    active: boolean;
  }>;
  items: Array<{
    ref_id: string;
    title: string;
    available: boolean;
    description: string;
    price: number;
    food_type: number; // 1 = Veg, 2 = Non-Veg, 3 = Egg, 4 = N/A
    category_ref_ids: string[];
    included_platforms: string[];
    tags: Record<string, string[]>;
  }>;
  taxes: Array<{
    code: string;
    title: string;
    description: string;
    active: boolean;
    structure: {
      type: "percentage";
      applicable_on: "item.price";
      value: number;
    };
    item_ref_ids: string[];
  }>;
}

function getBaseUrl(env: "staging" | "production"): string {
  return env === "production"
    ? "https://api.urbanpiper.com"
    : "https://staging.urbanpiper.com";
}

function mapDietaryToFoodType(tag: BulkMenuItemInput["dietaryTag"]): number {
  switch (tag) {
    case "NON_VEG":
      return 2;
    case "EGG":
      return 3;
    default:
      return 1; // VEG, VEGAN, JAIN
  }
}

/**
 * Builds an UrbanPiper Hub Catalogue Sync payload for bulk uploading an entire
 * restaurant's categories, items, and GST taxes in one API call.
 */
export function buildUrbanPiperCataloguePayload(params: {
  categories: BulkMenuCategoryInput[];
  menuItems: BulkMenuItemInput[];
  platforms?: Array<"swiggy" | "zomato">;
  flushExisting?: boolean;
}): UrbanPiperCataloguePayload {
  const platforms = params.platforms ?? ["swiggy", "zomato"];

  const categories = params.categories.map((c) => ({
    ref_id: c.id,
    name: c.name,
    description: c.name,
    sort_order: c.sortOrder ?? 1,
    active: true,
  }));

  const gst5ItemRefs: string[] = [];
  const gst18ItemRefs: string[] = [];

  const items = params.menuItems.map((item) => {
    const aggregatorPrice =
      item.prices.SWIGGY ?? item.prices.ZOMATO ?? item.prices.DEFAULT;
    if (!item.isMrp) {
      if (item.taxGroupId === "GST_18") {
        gst18ItemRefs.push(item.sku);
      } else if (item.taxGroupId !== "MRP_EXEMPT") {
        gst5ItemRefs.push(item.sku);
      }
    }
    return {
      ref_id: item.sku,
      title: item.name,
      available: true,
      description: item.description ?? "",
      price: aggregatorPrice,
      food_type: mapDietaryToFoodType(item.dietaryTag),
      category_ref_ids: [item.categoryId],
      included_platforms: platforms,
      tags: {
        default: item.kitchenStation ? [item.kitchenStation] : [],
      },
    };
  });

  const taxes: UrbanPiperCataloguePayload["taxes"] = [];
  if (gst5ItemRefs.length > 0) {
    taxes.push(
      {
        code: "CGST_2_5",
        title: "CGST",
        description: "CGST 2.5%",
        active: true,
        structure: { type: "percentage", applicable_on: "item.price", value: 2.5 },
        item_ref_ids: gst5ItemRefs,
      },
      {
        code: "SGST_2_5",
        title: "SGST",
        description: "SGST 2.5%",
        active: true,
        structure: { type: "percentage", applicable_on: "item.price", value: 2.5 },
        item_ref_ids: gst5ItemRefs,
      },
    );
  }
  if (gst18ItemRefs.length > 0) {
    taxes.push(
      {
        code: "CGST_9",
        title: "CGST 9%",
        description: "CGST 9%",
        active: true,
        structure: { type: "percentage", applicable_on: "item.price", value: 9 },
        item_ref_ids: gst18ItemRefs,
      },
      {
        code: "SGST_9",
        title: "SGST 9%",
        description: "SGST 9%",
        active: true,
        structure: { type: "percentage", applicable_on: "item.price", value: 9 },
        item_ref_ids: gst18ItemRefs,
      },
    );
  }

  return {
    flush_categories: Boolean(params.flushExisting),
    flush_items: Boolean(params.flushExisting),
    categories,
    items,
    taxes,
  };
}

/**
 * Pushes the entire restaurant menu in bulk to UrbanPiper's Catalogue Sync endpoint.
 */
export async function pushBulkMenuToUrbanPiper(
  creds: UrbanPiperCredentials,
  payload: UrbanPiperCataloguePayload,
): Promise<{ ok: boolean; status: number; response: unknown }> {
  const url = `${getBaseUrl(creds.environment)}/external/api/v1/inventory/locations/${encodeURIComponent(creds.locationRefId)}/`;
  const res = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `apikey ${creds.username}:${creds.apiKey}`,
    },
    body: JSON.stringify(payload),
  });
  let body: unknown = null;
  try {
    body = await res.json();
  } catch {
    body = await res.text();
  }
  return { ok: res.ok, status: res.status, response: body };
}

/**
 * Updates an order's status on UrbanPiper (Acknowledged / Food Ready / Cancelled).
 */
export async function updateUrbanPiperOrderStatus(
  creds: UrbanPiperCredentials,
  orderId: string,
  newStatus: "Acknowledged" | "Food Ready" | "Dispatched" | "Completed" | "Cancelled",
  message?: string,
): Promise<{ ok: boolean; status: number; response: unknown }> {
  const url = `${getBaseUrl(creds.environment)}/external/api/v1/orders/${encodeURIComponent(orderId)}/status/`;
  const res = await fetch(url, {
    method: "PUT",
    headers: {
      "Content-Type": "application/json",
      Authorization: `apikey ${creds.username}:${creds.apiKey}`,
    },
    body: JSON.stringify({
      new_status: newStatus,
      message: message ?? newStatus,
    }),
  });
  let body: unknown = null;
  try {
    body = await res.json();
  } catch {
    body = await res.text();
  }
  return { ok: res.ok, status: res.status, response: body };
}

/**
 * Toggles item stock availability on UrbanPiper (syncs to Swiggy & Zomato).
 */
export async function toggleUrbanPiperItemStock(
  creds: UrbanPiperCredentials,
  itemRefIds: string[],
  inStock: boolean,
): Promise<{ ok: boolean; status: number; response: unknown }> {
  const url = `${getBaseUrl(creds.environment)}/hub/api/v1/items/`;
  const res = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `apikey ${creds.username}:${creds.apiKey}`,
    },
    body: JSON.stringify({
      location_ref_id: creds.locationRefId,
      item_ref_ids: itemRefIds,
      action: inStock ? "enable" : "disable",
    }),
  });
  let body: unknown = null;
  try {
    body = await res.json();
  } catch {
    body = await res.text();
  }
  return { ok: res.ok, status: res.status, response: body };
}

/**
 * Parses an incoming UrbanPiper Order Relay webhook payload into YAM POS's AggregatorOrder.
 */
export function parseUrbanPiperOrderWebhook(
  restaurantSlug: string,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  raw: any,
): Omit<AggregatorOrder, "id" | "status" | "autoAccepted"> & { instructions?: string } {
  const details = raw?.order?.details ?? {};
  const customer = raw?.customer ?? {};
  const rawItems = Array.isArray(raw?.order?.items) ? raw.order.items : [];

  const rawChannel = String(details.channel ?? "swiggy").toUpperCase();
  const channel: AggregatorChannel =
    rawChannel.includes("ZOMATO")
      ? "ZOMATO"
      : rawChannel.includes("ONDC")
        ? "ONDC"
        : "SWIGGY";

  const externalOrderId = String(
    details.ext_platforms?.[0]?.id ?? details.id ?? `UP-${Date.now()}`,
  );

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const items = rawItems.map((it: any) => ({
    sku: String(it.merchant_id ?? it.id ?? it.title ?? "ITEM"),
    name: String(it.title ?? "Item"),
    quantity: Number(it.quantity ?? 1),
    unitPrice: Number(it.price ?? 0),
    modifiers: Array.isArray(it.options_to_add)
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      ? it.options_to_add.map((opt: any) => String(opt.title ?? "")).filter(Boolean)
      : undefined,
  }));

  const charges = Array.isArray(details.charges) ? details.charges : [];
  const packagingCharge = charges.reduce(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (sum: number, c: any) => sum + Number(c.value ?? 0),
    0,
  );

  const subtotal = Number(
    details.order_subtotal ??
      items.reduce((s: number, i: { unitPrice: number; quantity: number }) => s + i.unitPrice * i.quantity, 0),
  );
  const taxAmount = Number(details.total_taxes ?? 0);
  const grandTotal = Number(details.order_total ?? subtotal + packagingCharge);

  return {
    externalOrderId,
    restaurantSlug,
    channel,
    customerName: String(customer.name ?? "Online Customer"),
    customerPhone: customer.phone ? String(customer.phone) : undefined,
    items,
    subtotal,
    packagingCharge,
    taxAmount,
    grandTotal,
    commissionPercent: 0,
    receivedAt: details.created
      ? new Date(Number(details.created)).toISOString()
      : new Date().toISOString(),
    instructions: details.instructions ? String(details.instructions) : undefined,
  };
}
