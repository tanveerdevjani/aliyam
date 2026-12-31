import {
  createIndiaGstCompositionPreset,
  createIndiaGstRegularPreset,
  createUaeVatPreset,
  createUsSalesTaxPreset,
  type IndiaGstMode,
  type TaxProfile,
} from "@yam/domain-core";
import {
  channelOrderKey,
  DEFAULT_PRINT_SETTINGS,
  tableKey,
  type PlatformState,
  type RestaurantWorkspace,
  type TableOrderState,
} from "./types";

const PLATFORM_STORAGE_KEY = "yam_pos_platform_v2";

export async function hashPassword(plain: string): Promise<string> {
  if (typeof crypto !== "undefined" && crypto.subtle) {
    const data = new TextEncoder().encode(`yam-pos-salt:${plain}`);
    const digest = await crypto.subtle.digest("SHA-256", data);
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
  }
  let h = 2166136261;
  for (let i = 0; i < plain.length; i++) {
    h ^= plain.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return `fnv1a_${(h >>> 0).toString(16)}`;
}

export function buildTaxProfileForConfig(params: {
  countryCode: "IN" | "AE" | "US";
  indiaGstMode: IndiaGstMode;
  gstin: string;
  fssai: string;
}): TaxProfile {
  if (params.countryCode === "AE") {
    return createUaeVatPreset(params.gstin || undefined);
  }
  if (params.countryCode === "US") {
    return createUsSalesTaxPreset();
  }
  if (params.indiaGstMode === "COMPOSITION") {
    return createIndiaGstCompositionPreset({
      gstin: params.gstin || undefined,
      fssai: params.fssai || undefined,
    });
  }
  const preset = createIndiaGstRegularPreset({
    gstin: params.gstin || undefined,
    fssai: params.fssai || undefined,
  });
  // Only two choices when pricing an item: 5% GST on top, or GST already in the price.
  const { GST_5, GST_5_INCL, MRP_EXEMPT } = preset.taxGroups;
  const profile: TaxProfile = {
    ...preset,
    taxGroups: {
      GST_5: { ...GST_5, name: "5% GST extra (2.5% CGST + 2.5% SGST)" },
      GST_5_INCL,
      MRP_EXEMPT,
    },
  };
  if (params.indiaGstMode === "UNREGISTERED") {
    return { ...profile, indiaGstMode: "UNREGISTERED" };
  }
  return profile;
}

/** Older data keyed running orders by table code only, which mixed up equal codes in two sections. */
function migrateTableOrders(rw: RestaurantWorkspace): Record<string, TableOrderState> {
  const source = rw.tableOrders && typeof rw.tableOrders === "object" ? rw.tableOrders : {};
  const result: Record<string, TableOrderState> = {};
  for (const [key, order] of Object.entries(source)) {
    if (key.includes("::")) {
      result[key] = order;
      continue;
    }
    const area = (rw.areas ?? []).find((a) => a.tables.some((t) => t.code === key));
    if (area) {
      result[tableKey(area.id, key)] = {
        ...order,
        channel: "DINE_IN",
        tableCode: key,
        areaId: area.id,
        areaName: area.name,
      };
    } else {
      result[`${channelOrderKey("TAKEAWAY")}-${key}`] = { ...order, channel: "TAKEAWAY", tableCode: undefined };
    }
  }
  return result;
}

export function normalizeWorkspace(rw: RestaurantWorkspace): RestaurantWorkspace {
  let upiAccounts = Array.isArray(rw.upiAccounts) ? rw.upiAccounts : [];
  if (upiAccounts.length === 0 && rw.restaurant?.upiVpa?.trim()) {
    upiAccounts = [
      {
        id: "upi-legacy-1",
        alias: "Primary UPI",
        provider: "UPI",
        upiId: rw.restaurant.upiVpa.trim(),
        bankName: "",
        active: true,
      },
    ];
  }
  const stations =
    Array.isArray(rw.stations) && rw.stations.length > 0
      ? rw.stations
      : [{ code: "MAIN", name: "Main Kitchen", sendToKds: true }];
  const restaurant = {
    ...rw.restaurant,
    kdsEnabled: rw.restaurant.kdsEnabled ?? true,
    printSettings: { ...DEFAULT_PRINT_SETTINGS, ...rw.restaurant.printSettings },
  };
  let menuItems = rw.menuItems ?? [];
  if (restaurant.countryCode === "IN" && restaurant.indiaGstMode !== "COMPOSITION") {
    restaurant.taxProfile = buildTaxProfileForConfig(restaurant);
    const groups = restaurant.taxProfile.taxGroups;
    menuItems = menuItems.map((m) =>
      m.isMrp || groups[m.taxGroupId] ? m : { ...m, taxGroupId: "GST_5" },
    );
  }
  return {
    ...rw,
    restaurant,
    menuItems,
    stations,
    upiAccounts,
    tableOrders: migrateTableOrders(rw),
    printers: Array.isArray(rw.printers) ? rw.printers : [],
    cancelledOrders: Array.isArray(rw.cancelledOrders) ? rw.cancelledOrders : [],
    rolePermissions: rw.rolePermissions ?? {},
    creditSettlements: Array.isArray(rw.creditSettlements) ? rw.creditSettlements : [],
    expenses: Array.isArray(rw.expenses) ? rw.expenses : [],
    customExpenseCategories: Array.isArray(rw.customExpenseCategories) ? rw.customExpenseCategories : [],
    vendors: Array.isArray(rw.vendors) ? rw.vendors : [],
  };
}

export function loadPlatform(): PlatformState {
  try {
    const raw = localStorage.getItem(PLATFORM_STORAGE_KEY);
    if (!raw) return { platformAdmin: null, restaurants: {} };
    const parsed = JSON.parse(raw) as PlatformState;
    if (!parsed || typeof parsed !== "object") {
      return { platformAdmin: null, restaurants: {} };
    }
    const rawRestaurants = parsed.restaurants ?? {};
    const normalizedRestaurants: Record<string, RestaurantWorkspace> = {};
    for (const [slug, rw] of Object.entries(rawRestaurants)) {
      normalizedRestaurants[slug] = normalizeWorkspace(rw);
    }
    return {
      platformAdmin: parsed.platformAdmin ?? null,
      restaurants: normalizedRestaurants,
    };
  } catch {
    return { platformAdmin: null, restaurants: {} };
  }
}

export function savePlatform(state: PlatformState): void {
  localStorage.setItem(PLATFORM_STORAGE_KEY, JSON.stringify(state));
}

export function clearPlatform(): void {
  localStorage.removeItem(PLATFORM_STORAGE_KEY);
}
