import { describe, expect, it } from "vitest";
import {
  calculateBill,
  COMPOSITION_DECLARATION,
  createIndiaGstCompositionPreset,
  createIndiaGstRegularPreset,
  createUaeVatPreset,
  createUsSalesTaxPreset,
  formatCurrency,
} from "./index.js";

describe("Composable Currency & Tax Engine", () => {
  it("calculates Indian GST 5% exclusive with CGST/SGST split and NEAREST_1 rounding", () => {
    const profile = createIndiaGstRegularPreset({ gstin: "27ABCDE1234F1Z5" });
    const bill = calculateBill(
      {
        lines: [
          { lineId: "1", itemName: "Paneer Tikka", quantity: 2, unitPrice: 245, taxGroupId: "GST_5" },
          { lineId: "2", itemName: "Butter Naan", quantity: 3, unitPrice: 55, taxGroupId: "GST_5" },
        ],
      },
      profile,
    );

    expect(bill.documentType).toBe("TAX_INVOICE");
    expect(bill.subtotal).toBe(655);
    expect(bill.taxableValue).toBe(655);
    expect(bill.totalTax).toBe(32.76); // 24.50 + 8.26 (2.5% CGST + 2.5% SGST per line)
    expect(bill.unroundedTotal).toBe(687.76);
    expect(bill.grandTotal).toBe(688);
    expect(bill.roundOff).toBe(0.24);
    expect(bill.taxBreakdown.map((t) => t.code)).toEqual(["CGST", "SGST"]);
  });

  it("calculates Indian GST inclusive pricing by back-calculating taxable value", () => {
    const profile = createIndiaGstRegularPreset({ pricingMode: "INCLUSIVE" });
    const bill = calculateBill(
      {
        lines: [{ lineId: "1", itemName: "Cold Coffee", quantity: 1, unitPrice: 105, taxGroupId: "GST_5" }],
      },
      profile,
    );

    expect(bill.taxableValue).toBe(100);
    expect(bill.totalTax).toBe(5);
    expect(bill.grandTotal).toBe(105);
  });

  it("enforces India Composition mode: BILL_OF_SUPPLY, zero tax, mandatory declaration", () => {
    const profile = createIndiaGstCompositionPreset({ gstin: "27ABCDE1234F1Z5" });
    const bill = calculateBill(
      {
        lines: [
          { lineId: "1", itemName: "Masala Dosa", quantity: 2, unitPrice: 90, taxGroupId: "EXEMPT_COMPOSITION" },
        ],
      },
      profile,
    );

    expect(bill.documentType).toBe("BILL_OF_SUPPLY");
    expect(bill.mandatoryHeaderNote).toBe(COMPOSITION_DECLARATION);
    expect(bill.totalTax).toBe(0);
    expect(bill.taxBreakdown).toHaveLength(0);
    expect(bill.grandTotal).toBe(180);
  });

  it("supports UAE VAT 5% inclusive and US multi-component Sales Tax exclusive", () => {
    const uae = createUaeVatPreset("100123456700003");
    const uaeBill = calculateBill(
      {
        lines: [{ lineId: "1", itemName: "Shawarma", quantity: 2, unitPrice: 21, taxGroupId: "VAT_5" }],
      },
      uae,
    );
    expect(uaeBill.taxableValue).toBe(40);
    expect(uaeBill.totalTax).toBe(2);
    expect(uaeBill.grandTotal).toBe(42);

    const us = createUsSalesTaxPreset(6, 2.25);
    const usBill = calculateBill(
      {
        lines: [{ lineId: "1", itemName: "Burger", quantity: 1, unitPrice: 20, taxGroupId: "SALES_TAX" }],
      },
      us,
    );
    expect(usBill.totalTax).toBe(1.65);
    expect(usBill.grandTotal).toBe(21.65);
  });

  it("allocates bill-level discount proportionally before computing tax", () => {
    const profile = createIndiaGstRegularPreset();
    const bill = calculateBill(
      {
        lines: [{ lineId: "1", itemName: "Biryani", quantity: 1, unitPrice: 300, taxGroupId: "GST_5" }],
        billDiscountAmount: 100,
      },
      profile,
    );

    expect(bill.totalDiscount).toBe(100);
    expect(bill.taxableValue).toBe(200);
    expect(bill.totalTax).toBe(10);
    expect(bill.grandTotal).toBe(210);
  });

  it("formats Indian and International currency grouping correctly", () => {
    const inr = createIndiaGstRegularPreset().currency;
    const usd = createUsSalesTaxPreset().currency;

    expect(formatCurrency(1234567.5, inr)).toBe("₹12,34,567.50");
    expect(formatCurrency(1234567.5, usd)).toBe("$1,234,567.50");
  });
});
