import { describe, expect, it } from "vitest";
import {
  buildWhatsAppDigitalBillUrl,
  calculateEarnedLoyaltyPoints,
  calculateLoyaltyRedemptionDiscount,
  calculateRecipeCost,
  deductInventoryForSale,
  PluginRegistry,
  type RawMaterial,
  type RecipeBom,
} from "./index.js";

describe("Phase 6: Inventory BOM, CRM Loyalty, WhatsApp Bill & Plugin SDK", () => {
  it("deducts raw materials via BOM, converts kg->g, computes COGS, and fires low-stock plugin hook", async () => {
    const materials: Record<string, RawMaterial> = {
      paneer: {
        id: "paneer",
        name: "Fresh Paneer",
        baseUnit: "g",
        currentStock: 500,
        reorderLevel: 250,
        costPerBaseUnit: 0.4, // ₹400/kg
      },
    };
    const recipes: Record<string, RecipeBom> = {
      "PNR-TIKKA": {
        sku: "PNR-TIKKA",
        ingredients: [{ materialId: "paneer", quantity: 0.15, unit: "kg" }], // 150g per plate
      },
    };

    expect(calculateRecipeCost(recipes["PNR-TIKKA"], materials)).toBe(60);

    const { updatedMaterials, lowStockAlerts } = deductInventoryForSale({
      soldItems: [{ sku: "PNR-TIKKA", quantity: 2 }], // 300g used -> 200g left (<= 250g reorder)
      recipes,
      materials,
    });

    expect(updatedMaterials.paneer.currentStock).toBe(200);
    expect(lowStockAlerts).toHaveLength(1);
    expect(lowStockAlerts[0].materialId).toBe("paneer");

    let notifiedCount = 0;
    const registry = new PluginRegistry();
    registry.register({
      id: "enterprise-erp-alert",
      version: "1.0.0",
      onStockLow(alerts) {
        notifiedCount = alerts.length;
      },
    });
    await registry.emitStockLow(lowStockAlerts);
    expect(notifiedCount).toBe(1);
  });

  it("calculates loyalty points, redemption discount, and WhatsApp digital bill URL", () => {
    const rule = { earnPointsPerCurrencyUnit: 0.01, currencyValuePerPoint: 1, minRedeemPoints: 50 };
    expect(calculateEarnedLoyaltyPoints(1250, rule)).toBe(12);
    expect(calculateLoyaltyRedemptionDiscount(80, 60, rule)).toEqual({
      pointsUsed: 60,
      discountAmount: 60,
    });
    expect(calculateLoyaltyRedemptionDiscount(30, 30, rule)).toEqual({
      pointsUsed: 0,
      discountAmount: 0,
    });

    const waUrl = buildWhatsAppDigitalBillUrl({
      phoneWithCountryCode: "+91 98220-00001",
      restaurantName: "Ajwaa Restaurant",
      billNumber: "C1-I-2627-000001",
      formattedTotal: "₹688.00",
    });
    expect(waUrl).toContain("https://wa.me/919822000001?text=");
    expect(waUrl).toContain("C1-I-2627-000001");
  });
});
