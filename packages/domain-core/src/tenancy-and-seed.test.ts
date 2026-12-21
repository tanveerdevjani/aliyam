import { describe, expect, it } from "vitest";
import {
  createIndiaGstRegularPreset,
  exportSeedPack,
  extractTenantSlugFromPath,
  formatCounterBillNumber,
  getIndianFinancialYearCode,
  importSeedPack,
  resolveTenantRoutes,
  SEED_PACK_SCHEMA_VERSION,
  validateTenantSlug,
  type CustomerSeedPack,
} from "./index.js";

describe("Tenancy Routing & Slug Validation", () => {
  it("resolves path-based URL, cookie path, and PWA scope for ajwaarestaurant", () => {
    const routes = resolveTenantRoutes("ajwaarestaurant", { customDomain: "pos.ajwaa.com" });

    expect(routes.publicUrl).toBe("https://www.yamsolutions.com/pos/ajwaarestaurant");
    expect(routes.customDomainUrl).toBe("https://pos.ajwaa.com");
    expect(routes.cookiePath).toBe("/pos/ajwaarestaurant/");
    expect(routes.pwaScope).toBe("/pos/ajwaarestaurant/");
    expect(routes.routes.billing).toBe("/pos/ajwaarestaurant/billing");
  });

  it("rejects reserved slugs and extracts valid slugs from pathnames", () => {
    expect(validateTenantSlug("super-admin").valid).toBe(false);
    expect(validateTenantSlug("api").valid).toBe(false);
    expect(validateTenantSlug("Ajwaa").valid).toBe(false);
    expect(validateTenantSlug("ajwaa-pune").valid).toBe(true);

    expect(extractTenantSlugFromPath("/pos/ajwaarestaurant/dashboard")).toBe("ajwaarestaurant");
    expect(extractTenantSlugFromPath("/pos/admin/dashboard")).toBeNull();
  });
});

describe("Counter Bill Numbering & Financial Year", () => {
  it("generates GST <= 16 char consecutive bill numbers with separate BOS series", () => {
    const fy = getIndianFinancialYearCode(new Date("2026-12-08T00:00:00Z"));
    expect(fy).toBe("2627");

    const inv = formatCounterBillNumber({
      counterPrefix: "C1",
      documentType: "TAX_INVOICE",
      financialYearCode: fy,
      sequence: 42,
    });
    expect(inv).toBe("C1-I-2627-000042");
    expect(inv.length).toBeLessThanOrEqual(16);

    const bos = formatCounterBillNumber({
      counterPrefix: "C1",
      documentType: "BILL_OF_SUPPLY",
      financialYearCode: fy,
      sequence: 1,
    });
    expect(bos).toBe("C1-B-2627-000001");
    expect(bos.length).toBeLessThanOrEqual(16);
  });
});

describe("Customer Seed Pack Loader", () => {
  const samplePack: CustomerSeedPack = {
    schemaVersion: SEED_PACK_SCHEMA_VERSION,
    exportedAt: "2026-12-08T10:00:00.000Z",
    restaurant: {
      slug: "ajwaarestaurant",
      name: "Ajwaa Restaurant - Pune",
      city: "Pune",
      countryCode: "IN",
      deploymentMode: "LOCAL_PC_HYBRID",
      billRetentionYears: 6,
      receiptHeader: ["Ajwaa Restaurant", "Pune, Maharashtra"],
      receiptFooter: ["Thank you! Visit again."],
    },
    taxProfile: createIndiaGstRegularPreset({ gstin: "27ABCDE1234F1Z5" }),
    counters: [
      { code: "C1", name: "Counter 1", isLanHub: true, billSeriesPrefix: "C1" },
      { code: "C2", name: "Counter 2", isLanHub: false, billSeriesPrefix: "C2" },
    ],
    areas: [
      {
        id: "main-hall",
        name: "Non-AC Hall",
        priceListCode: "DEFAULT",
        tables: [{ code: "T1", capacity: 4 }],
      },
    ],
    categories: [{ id: "starters", name: "Starters", sortOrder: 1 }],
    menuItems: [
      {
        sku: "PNR-TIKKA",
        shortCode: "101",
        name: "Paneer Tikka",
        categoryId: "starters",
        dietaryTag: "VEG",
        kitchenStation: "TANDOOR",
        taxGroupId: "GST_5",
        prices: { DEFAULT: 240, AC: 260, SWIGGY: 290 },
      },
    ],
  };

  it("round-trips a valid seed pack through export and import", () => {
    const json = exportSeedPack(samplePack);
    const loaded = importSeedPack(json);
    expect(loaded.ok).toBe(true);
    if (loaded.ok) {
      expect(loaded.pack.restaurant.slug).toBe("ajwaarestaurant");
      expect(loaded.pack.counters).toHaveLength(2);
    }
  });

  it("rejects broken category or tax group references", () => {
    const broken = {
      ...samplePack,
      menuItems: [{ ...samplePack.menuItems[0], categoryId: "missing-cat" }],
    };
    const res = importSeedPack(broken);
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.errors[0]).toContain("unknown categoryId");
    }
  });
});
