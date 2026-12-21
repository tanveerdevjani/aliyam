import type { AggregatorChannel, AggregatorOrder } from "./types.js";

export interface PayoutSettlementEntry {
  externalOrderId: string;
  channel: AggregatorChannel;
  settledAmount: number;
}

export interface OrderReconciliationRow {
  externalOrderId: string;
  channel: AggregatorChannel;
  orderGrandTotal: number;
  expectedCommission: number;
  gstOnCommission: number;
  expectedNetPayout: number;
  actualSettledPayout: number;
  variance: number; // negative means aggregator underpaid
  status: "MATCHED" | "UNDERPAID" | "OVERPAID" | "UNSETTLED";
}

export interface AggregatorReconciliationSummary {
  totalOrders: number;
  totalExpectedPayout: number;
  totalActualSettled: number;
  totalVariance: number;
  underpaidCount: number;
  rows: OrderReconciliationRow[];
}

function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

/**
 * Reconciles expected net realization (Grand Total - Commission - 18% GST on Commission)
 * against actual settled payouts from Swiggy/Zomato to flag payout discrepancies.
 */
export function reconcileAggregatorPayouts(
  orders: AggregatorOrder[],
  settlements: PayoutSettlementEntry[],
  gstOnCommissionPercent = 18,
): AggregatorReconciliationSummary {
  const settlementMap = new Map<string, PayoutSettlementEntry>();
  for (const s of settlements) {
    settlementMap.set(s.externalOrderId, s);
  }

  const rows: OrderReconciliationRow[] = [];
  let totalExpectedPayout = 0;
  let totalActualSettled = 0;
  let underpaidCount = 0;

  for (const order of orders) {
    if (order.status === "REJECTED") continue;

    const expectedCommission = round2((order.grandTotal * order.commissionPercent) / 100);
    const gstOnCommission = round2((expectedCommission * gstOnCommissionPercent) / 100);
    const expectedNetPayout = round2(order.grandTotal - expectedCommission - gstOnCommission);

    const settled = settlementMap.get(order.externalOrderId);
    const actualSettledPayout = settled ? round2(settled.settledAmount) : 0;
    const variance = round2(actualSettledPayout - expectedNetPayout);

    let status: OrderReconciliationRow["status"] = "UNSETTLED";
    if (settled) {
      if (Math.abs(variance) <= 0.5) {
        status = "MATCHED";
      } else if (variance < 0) {
        status = "UNDERPAID";
        underpaidCount += 1;
      } else {
        status = "OVERPAID";
      }
    }

    totalExpectedPayout = round2(totalExpectedPayout + expectedNetPayout);
    totalActualSettled = round2(totalActualSettled + actualSettledPayout);

    rows.push({
      externalOrderId: order.externalOrderId,
      channel: order.channel,
      orderGrandTotal: order.grandTotal,
      expectedCommission,
      gstOnCommission,
      expectedNetPayout,
      actualSettledPayout,
      variance,
      status,
    });
  }

  return {
    totalOrders: rows.length,
    totalExpectedPayout,
    totalActualSettled,
    totalVariance: round2(totalActualSettled - totalExpectedPayout),
    underpaidCount,
    rows,
  };
}
