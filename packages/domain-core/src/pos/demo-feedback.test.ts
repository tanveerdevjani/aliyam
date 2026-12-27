import { describe, expect, it } from "vitest";
import {
  calculateBill,
  createIndiaGstRegularPreset,
  formatDailyBillNumber,
  generateZReport,
  getAddedTaxes,
  getBillDateCode,
  renderAggregatorItemSlip,
  renderThermalReceipt,
  type FinalizedBill,
  type PaymentTender,
} from "../index.js";

const profile = createIndiaGstRegularPreset();

function makeBill(
  lines: Array<{ name: string; price: number; group?: string; mrp?: boolean }>,
  extra: Partial<FinalizedBill> = {},
  payments?: PaymentTender[],
): FinalizedBill {
  const calculation = calculateBill(
    {
      lines: lines.map((l, i) => ({
        lineId: String(i),
        itemName: l.name,
        quantity: 1,
        unitPrice: l.price,
        taxGroupId: l.group,
        isMrp: l.mrp,
      })),
    },
    profile,
  );
  return {
    id: "b",
    customerId: "c",
    restaurantId: "r",
    counterId: "C1",
    billNumber: "26122026-001",
    documentType: calculation.documentType,
    orderType: "DINE_IN",
    status: "FINALIZED",
    issuedAt: "2026-12-26T10:00:00.000Z",
    cashierName: "Ali",
    calculation,
    payments: payments ?? [{ method: "CASH", amount: calculation.grandTotal }],
    ...extra,
  };
}

const print = (bill: FinalizedBill) =>
  renderThermalReceipt({ bill, restaurantName: "Test", taxProfile: profile });

describe("GST included in price", () => {
  it("prints a single total with no tax wording, but still reports GST payable", () => {
    const bill = makeBill([
      { name: "Biryani", price: 210, group: "GST_5_INCL" },
      { name: "Water", price: 20, group: "MRP_EXEMPT", mrp: true },
    ]);
    const text = print(bill);
    expect(bill.calculation.grandTotal).toBe(230);
    expect(text).toContain("TOTAL");
    expect(text).not.toMatch(/GRAND TOTAL|Subtotal|CGST|SGST|TAX INVOICE|SAC/);

    const report = generateZReport([bill]);
    expect(report.totalTaxCollected).toBe(10);
    expect(report.gstTaxableSales).toBe(200);
    expect(report.nonGstSales).toBe(20);
  });

  it("shows only the GST added on top when a bill mixes both price types", () => {
    const bill = makeBill([
      { name: "Biryani", price: 210, group: "GST_5_INCL" },
      { name: "Kebab", price: 100, group: "GST_5" },
    ]);
    expect(getAddedTaxes(bill.calculation).map((t) => t.amount)).toEqual([2.5, 2.5]);
    expect(bill.calculation.grandTotal).toBe(315);
    expect(print(bill)).toContain("GRAND TOTAL");
  });
});

describe("daily bill numbers", () => {
  it("restarts per business day and keeps after-midnight bills in the previous day", () => {
    expect(formatDailyBillNumber(getBillDateCode(new Date(2026, 11, 26, 20)), 1)).toBe("26122026-001");
    expect(getBillDateCode(new Date(2026, 11, 27, 1))).toBe("26122026");
    expect(getBillDateCode(new Date(2026, 11, 27, 9))).toBe("27122026");
  });
});

describe("Swiggy / Zomato manual orders", () => {
  it("counts orders without adding any amount", () => {
    const aggregator = makeBill([{ name: "Biryani", price: 250, group: "GST_5" }], {}, [
      { method: "AGGREGATOR_SETTLEMENT", amount: 263 },
    ]);
    const report = generateZReport([aggregator, makeBill([{ name: "Biryani", price: 100, group: "GST_5" }])]);
    expect(report.totalBills).toBe(2);
    expect(report.aggregatorOrders).toBe(1);
    expect(report.grandTotalCollected).toBe(105);
    expect(report.paymentBreakdown.AGGREGATOR_SETTLEMENT).toBe(0);
    expect(report.topItems[0]).toEqual({ itemName: "Biryani", quantity: 2, revenue: 105 });
  });

  it("prints the order id and items without prices", () => {
    const slip = renderAggregatorItemSlip({
      restaurantName: "Test",
      channel: "SWIGGY",
      externalOrderId: "SWG-1",
      issuedAt: "2026-12-26T10:00:00.000Z",
      items: [{ name: "Biryani", quantity: 2 }],
    });
    expect(slip).toContain("#SWG-1");
    expect(slip).not.toContain("₹");
  });
});

describe("credit and delivery", () => {
  it("counts a credit sale once: on the bill day, not again when it is paid", () => {
    const credit = makeBill([{ name: "Biryani", price: 100, group: "GST_5" }], {}, [
      { method: "CREDIT_TAB", amount: 105 },
    ]);
    const settlement = {
      id: "s",
      billId: credit.id,
      billNumber: credit.billNumber,
      customerName: "A",
      customerPhone: "9",
      amount: 105,
      method: "CASH" as const,
      paidAt: "2027-01-05T10:00:00.000Z",
      receivedBy: "Ali",
    };
    expect(generateZReport([credit], []).grandTotalCollected).toBe(105);
    const laterDay = generateZReport([], [settlement]);
    expect(laterDay.grandTotalCollected).toBe(0);
    expect(laterDay.creditRecoveriesByMode.CASH).toBe(105);
  });

  it("prints the delivery phone and wrapped address", () => {
    const text = print(
      makeBill([{ name: "Biryani", price: 100, group: "GST_5" }], {
        orderType: "DELIVERY",
        delivery: {
          name: "Rahul",
          phone: "9876543210",
          address: "Flat 12, Rose Apartments, Near City Hospital, FC Road, Shivajinagar, Pune",
        },
      }),
    );
    expect(text).toContain("Phone: 9876543210");
    expect(text).toContain("Shivajinagar");
    expect(Math.max(...text.split("\n").map((l) => l.length))).toBeLessThanOrEqual(48);
  });
});
