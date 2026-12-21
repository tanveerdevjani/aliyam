import { describe, expect, it } from "vitest";
import {
  buildDeltaKots,
  buildUpiPaymentUri,
  calculateBill,
  createIndiaGstRegularPreset,
  generateExpenseReport,
  generateZReport,
  getExpenseCategoryLabel,
  renderKotSlip,
  renderThermalReceipt,
  type CreditSettlement,
  type DailyExpense,
  type FinalizedBill,
} from "../index.js";

describe("Phase 2 POS Domain: UPI, Delta KOT, Thermal Receipt & Z-Report", () => {
  it("generates a standard NPCI UPI deep-link URI without a payment gateway", () => {
    const uri = buildUpiPaymentUri({
      vpa: "ajwaa@upi",
      payeeName: "Ajwaa Restaurant",
      amount: 688,
      billNumber: "C1-I-2627-000001",
    });
    expect(uri).toContain("upi://pay?");
    expect(uri).toContain("pa=ajwaa%40upi");
    expect(uri).toContain("am=688.00");
    expect(uri).toContain("tr=C1-I-2627-000001");
  });

  it("splits delta KOTs by kitchen station and renders 80mm KOT slip", () => {
    const kots = buildDeltaKots({
      orderType: "DINE_IN",
      tableCode: "T3",
      nextKotNumber: 10,
      nowIso: "2026-12-08T14:30:00.000Z",
      items: [
        {
          lineId: "1",
          sku: "PNR",
          name: "Paneer Tikka",
          quantity: 2,
          unitPrice: 240,
          kitchenStation: "TANDOOR",
          kitchenNote: "Less spicy",
          kotPrintedQty: 1,
        },
        {
          lineId: "2",
          sku: "COF",
          name: "Cold Coffee",
          quantity: 1,
          unitPrice: 120,
          kitchenStation: "CAFE_BAR",
          kotPrintedQty: 0,
        },
      ],
    });

    expect(kots).toHaveLength(2);
    expect(kots[0].station).toBe("TANDOOR");
    expect(kots[0].items[0].deltaQty).toBe(1);
    const slip = renderKotSlip(kots[0], "80mm");
    expect(slip).toContain("KOT #10 [TANDOOR]");
    expect(slip).toContain("Less spicy");
  });

  it("renders 80mm Tax Invoice receipt and computes Z-Report excluding voided bills", () => {
    const profile = createIndiaGstRegularPreset({
      gstin: "27ABCDE1234F1Z5",
      fssai: "11524001000123",
    });
    const calc = calculateBill(
      {
        lines: [{ lineId: "1", itemName: "Chicken Biryani", quantity: 2, unitPrice: 280, taxGroupId: "GST_5" }],
      },
      profile,
    );

    const bill1: FinalizedBill = {
      id: "b1",
      customerId: "cust-1",
      restaurantId: "rest-1",
      counterId: "C1",
      billNumber: "C1-I-2627-000001",
      documentType: calc.documentType,
      orderType: "DINE_IN",
      tableCode: "T1",
      status: "FINALIZED",
      issuedAt: "2026-12-08T14:40:00.000Z",
      cashierName: "Ravi",
      calculation: calc,
      payments: [
        { method: "CASH", amount: 300 },
        { method: "UPI", amount: calc.grandTotal - 300 },
      ],
    };

    const bill2Voided: FinalizedBill = {
      ...bill1,
      id: "b2",
      billNumber: "C1-I-2627-000002",
      status: "VOIDED",
      voidReason: "Customer walked out",
    };

    const receipt = renderThermalReceipt({
      bill: bill1,
      restaurantName: "Ajwaa Restaurant",
      headerLines: ["FC Road, Pune"],
      footerLines: ["Thank you!"],
      taxProfile: profile,
      width: "80mm",
    });
    expect(receipt).toContain("TAX INVOICE");
    expect(receipt).toContain("27ABCDE1234F1Z5");
    expect(receipt).toContain("Chicken Biryani");

    const zReport = generateZReport([bill1, bill2Voided]);
    expect(zReport.totalBills).toBe(1);
    expect(zReport.voidedBills).toBe(1);
    expect(zReport.grandTotalCollected).toBe(calc.grandTotal);
    expect(zReport.paymentBreakdown.CASH).toBe(300);
    expect(zReport.paymentBreakdown.UPI).toBe(calc.grandTotal - 300);
  });

  it("tracks multiple UPI accounts, credit bills & later credit recoveries, and daily expenses", () => {
    const profile = createIndiaGstRegularPreset({ gstin: "27ABCDE1234F1Z5" });
    const calc = calculateBill(
      { lines: [{ lineId: "1", itemName: "Mutton Biryani", quantity: 1, unitPrice: 400, taxGroupId: "GST_5" }] },
      profile,
    );

    const upiBill: FinalizedBill = {
      id: "b-upi",
      customerId: "c1",
      restaurantId: "r1",
      counterId: "C1",
      billNumber: "C1-I-2627-000010",
      documentType: calc.documentType,
      orderType: "DINE_IN",
      status: "FINALIZED",
      issuedAt: "2026-12-09T10:00:00.000Z",
      cashierName: "Ali",
      calculation: calc,
      payments: [
        {
          method: "UPI",
          amount: calc.grandTotal,
          upiAccountId: "upi-1",
          upiAlias: "Counter 1 PhonePe",
          upiProvider: "PhonePe",
          upiId: "shop1@ybl",
          upiBankName: "HDFC Bank",
        },
      ],
    };

    const creditBill: FinalizedBill = {
      ...upiBill,
      id: "b-credit",
      billNumber: "C1-I-2627-000011",
      payments: [{ method: "CREDIT_TAB", amount: calc.grandTotal }],
      creditCustomer: { name: "Rahul", phone: "9876543210" },
      creditStatus: "PENDING",
      creditPaidAmount: 0,
    };

    const receipt = renderThermalReceipt({
      bill: creditBill,
      restaurantName: "Ajwaa Restaurant",
      taxProfile: profile,
    });
    expect(receipt).toContain("CREDIT (PENDING)");
    expect(receipt).toContain("Rahul");
    expect(receipt).toContain("9876543210");

    const settlement: CreditSettlement = {
      id: "cs-1",
      billId: "b-old-credit",
      billNumber: "C1-I-2627-000001",
      customerName: "Imran",
      customerPhone: "9988776655",
      amount: 500,
      method: "UPI",
      paidAt: "2026-12-09T14:00:00.000Z",
      receivedBy: "Ali",
      upiAccountId: "upi-1",
      upiAlias: "Counter 1 PhonePe",
      upiProvider: "PhonePe",
      upiId: "shop1@ybl",
      upiBankName: "HDFC Bank",
    };

    const zReport = generateZReport([upiBill, creditBill], [settlement]);
    expect(zReport.paymentBreakdown.UPI).toBe(calc.grandTotal);
    expect(zReport.paymentBreakdown.CREDIT_TAB).toBe(calc.grandTotal);
    expect(zReport.creditRecoveriesTotal).toBe(500);
    expect(zReport.creditRecoveriesByMode.UPI).toBe(500);
    expect(zReport.upiAccountBreakdown).toHaveLength(1);
    expect(zReport.upiAccountBreakdown[0].alias).toBe("Counter 1 PhonePe");
    expect(zReport.upiAccountBreakdown[0].count).toBe(2);
    expect(zReport.upiAccountBreakdown[0].amount).toBe(calc.grandTotal + 500);

    const expenses: DailyExpense[] = [
      {
        id: "e1",
        category: "CHICKEN",
        description: "20kg chicken",
        amount: 4200,
        paymentMode: "CASH",
        vendorOrStaffName: "Raju Chicken",
        expenseAt: "2026-12-09T07:30:00.000Z",
        recordedBy: "Owner",
      },
      {
        id: "e2",
        category: "cat-gas",
        description: "Commercial LPG cylinder",
        amount: 2100,
        paymentMode: "UPI",
        vendorOrStaffName: "HP Gas Agency",
        expenseAt: "2026-12-09T08:00:00.000Z",
        recordedBy: "Owner",
      },
      {
        id: "e3",
        category: "STAFF_ADVANCE",
        description: "Advance to Raju",
        amount: 1000,
        paymentMode: "CASH",
        expenseAt: "2026-12-09T12:00:00.000Z",
        recordedBy: "Owner",
      },
    ];

    const expReport = generateExpenseReport(expenses);
    expect(expReport.totalExpenses).toBe(7300);
    expect(expReport.expenseCount).toBe(3);
    expect(expReport.byPaymentMode.CASH).toBe(5200);
    expect(expReport.byPaymentMode.UPI).toBe(2100);
    expect(expReport.byCategory[0].category).toBe("CHICKEN");
    expect(expReport.byVendor[0].vendorName).toBe("Raju Chicken");
    expect(expReport.byVendor[0].amount).toBe(4200);
    expect(getExpenseCategoryLabel("cat-gas", [{ id: "cat-gas", name: "Gas Cylinder" }])).toBe("Gas Cylinder");
  });

  it("charges 0 additional GST on MRP items and breaks down sales by food counter / station", () => {
    const profile = createIndiaGstRegularPreset({ gstin: "27ABCDE1234F1Z5" });
    const calc = calculateBill(
      {
        lines: [
          {
            lineId: "1",
            itemName: "Chicken Shawarma",
            quantity: 2,
            unitPrice: 150,
            taxGroupId: "GST_5",
            kitchenStation: "SHAWARMA",
          },
          {
            lineId: "2",
            itemName: "Water Bottle 1L",
            quantity: 1,
            unitPrice: 20,
            taxGroupId: "GST_5",
            isMrp: true,
            kitchenStation: "MAIN",
          },
        ],
      },
      profile,
    );

    // 300 * 5% = 15 GST on Shawarma; 20 * 0% = 0 GST on MRP water bottle => Grand Total = 335
    expect(calc.totalTax).toBe(15);
    expect(calc.grandTotal).toBe(335);
    expect(calc.lines[1].taxAmount).toBe(0);
    expect(calc.lines[1].lineTotal).toBe(20);

    const bill: FinalizedBill = {
      id: "b-mix",
      customerId: "c1",
      restaurantId: "r1",
      counterId: "C1",
      billNumber: "C1-I-2627-000020",
      documentType: calc.documentType,
      orderType: "DINE_IN",
      status: "FINALIZED",
      issuedAt: "2026-12-13T15:00:00.000Z",
      cashierName: "Ali",
      calculation: calc,
      payments: [{ method: "CASH", amount: calc.grandTotal }],
    };

    const report = generateZReport([bill]);
    expect(report.stationSalesBreakdown).toHaveLength(2);
    expect(report.stationSalesBreakdown[0]).toEqual({ station: "SHAWARMA", itemQty: 2, revenue: 315 });
    expect(report.stationSalesBreakdown[1]).toEqual({ station: "MAIN", itemQty: 1, revenue: 20 });
    expect(report.counterSalesBreakdown[0]).toEqual({ counterId: "C1", billCount: 1, revenue: 335 });
  });
});
