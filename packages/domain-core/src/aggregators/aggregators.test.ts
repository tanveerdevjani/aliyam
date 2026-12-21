import { describe, expect, it } from "vitest";
import {
  canTransitionAggregatorOrder,
  reconcileAggregatorPayouts,
  shouldAutoAcceptOrder,
  type AggregatorOrder,
} from "../index.js";

describe("Phase 5 Aggregators: Lifecycle, Auto-Accept & Payout Reconciliation", () => {
  it("enforces valid Zomato/Swiggy order state transitions and auto-accept rules", () => {
    expect(canTransitionAggregatorOrder("RELAYED", "CONFIRMED")).toBe(true);
    expect(canTransitionAggregatorOrder("CONFIRMED", "READY")).toBe(true);
    expect(canTransitionAggregatorOrder("RELAYED", "DELIVERED")).toBe(false);

    const rules = [{ channel: "SWIGGY" as const, enabled: true, maxOrderValue: 2000 }];
    expect(shouldAutoAcceptOrder({ channel: "SWIGGY", grandTotal: 650 }, rules)).toBe(true);
    expect(shouldAutoAcceptOrder({ channel: "SWIGGY", grandTotal: 2500 }, rules)).toBe(false);
    expect(shouldAutoAcceptOrder({ channel: "ZOMATO", grandTotal: 500 }, rules)).toBe(false);
  });

  it("flags underpaid aggregator settlements accurately", () => {
    const orders: AggregatorOrder[] = [
      {
        id: "ord-1",
        externalOrderId: "SWG-1001",
        restaurantSlug: "ajwaarestaurant",
        channel: "SWIGGY",
        status: "DELIVERED",
        customerName: "Amit",
        items: [{ sku: "CHK-BIRYANI", name: "Chicken Biryani", quantity: 2, unitPrice: 360 }],
        subtotal: 720,
        packagingCharge: 30,
        taxAmount: 37.5,
        grandTotal: 1000,
        commissionPercent: 20, // 200 commission + 36 GST on commission = 236 -> expected 764
        receivedAt: "2026-12-08T13:00:00.000Z",
        autoAccepted: true,
      },
    ];

    const report = reconcileAggregatorPayouts(orders, [
      { externalOrderId: "SWG-1001", channel: "SWIGGY", settledAmount: 720 },
    ]);

    expect(report.totalExpectedPayout).toBe(764);
    expect(report.totalActualSettled).toBe(720);
    expect(report.totalVariance).toBe(-44);
    expect(report.underpaidCount).toBe(1);
    expect(report.rows[0].status).toBe("UNDERPAID");
  });
});
