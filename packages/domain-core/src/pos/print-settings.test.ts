import { describe, expect, it } from "vitest";
import { createIndiaGstRegularPreset } from "../tax/presets.js";
import { calculateBill } from "../tax/engine.js";
import { isTimeOfDayInWindow } from "./business-day.js";
import { getSlipColumns, renderKotSlip, renderThermalReceipt } from "./escpos.js";
import type { FinalizedBill } from "./types.js";

const local = (h: number, m = 0) => new Date(2026, 11, 31, h, m).toISOString();

describe("print settings", () => {
  const taxProfile = createIndiaGstRegularPreset({ gstin: "27ABCDE1234F1Z5" });
  const calculation = calculateBill(
    { lines: [{ lineId: "1", itemName: "Special Chicken Biryani Full Plate", quantity: 2, unitPrice: 1250, taxGroupId: "GST_5" }] },
    taxProfile,
  );
  const bill = {
    id: "b", customerId: "c", restaurantId: "r", counterId: "C1", billNumber: "31122026-001", documentType: "TAX_INVOICE",
    orderType: "DELIVERY", status: "FINALIZED", issuedAt: local(23, 47), cashierName: "Asha", calculation,
    delivery: { name: "", phone: "", address: "MG Road" },
    payments: [{ method: "UPI", amount: calculation.grandTotal, upiAlias: "Counter QR", upiId: "shop@ybl", upiProvider: "PhonePe" }],
  } as FinalizedBill;
  const render = (width: number, hideTime = false) =>
    renderThermalReceipt({ bill, restaurantName: "A Very Long Restaurant Name And Family Dhaba", taxProfile, width, hideTime });

  it("never prints the UPI account", () => {
    const text = render(48);
    expect(text).toContain("Paid (UPI)");
    expect(text).not.toMatch(/shop@ybl|Counter QR|PhonePe/);
  });

  it("can leave out the time but keeps the date", () => {
    expect(render(48)).toContain("2026-12-31 23:47");
    expect(render(48, true)).toContain("2026-12-31");
    expect(render(48, true)).not.toContain("23:47");
  });

  it("fits every size without cutting names or bill numbers", () => {
    for (const paper of ["80mm", "58mm"] as const) {
      for (const size of ["SMALL", "NORMAL", "LARGE", "XLARGE"] as const) {
        const cols = getSlipColumns(paper, size);
        const text = render(cols);
        expect(Math.max(...text.split("\n").map((l) => l.length))).toBeLessThanOrEqual(cols);
        expect(text).toContain("31122026-001");
        for (const word of ["Special", "Biryani", "Plate", "DHABA"]) expect(text).toContain(word);
        const kot = renderKotSlip(
          { kotId: "k", kotNumber: 7, station: "MAIN", orderType: "DINE_IN", tableCode: "T1 - Family Section", createdAt: local(12), items: [{ name: "Special Chicken Biryani Full Plate", deltaQty: 2 }] },
          cols,
        );
        expect(Math.max(...kot.split("\n").map((l) => l.length))).toBeLessThanOrEqual(cols);
        expect(kot).toContain("+2");
      }
    }
  });

  it("handles a no-time window that crosses midnight", () => {
    for (const [h, inside] of [[22, false], [23, true], [2, true], [6, true], [7, false], [12, false]] as const) {
      expect(isTimeOfDayInWindow(local(h), "23:00", "07:00")).toBe(inside);
    }
    expect(isTimeOfDayInWindow(local(14), "13:00", "15:00")).toBe(true);
  });
});
