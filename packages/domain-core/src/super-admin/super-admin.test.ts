import { describe, expect, it } from "vitest";
import {
  calculateBill,
  createIndiaGstRegularPreset,
  exportBillsToTallyXml,
  type FinalizedBill,
} from "../index.js";
import { signOfflineLicenseToken, verifyOfflineLicenseToken } from "../server.js";

describe("Phase 4 Super-Admin Domain: Signed Offline Licenses & Tally XML Export", () => {
  const secret = "test-super-admin-signing-key";

  it("signs and verifies a valid offline license token and rejects tampered or expired tokens", () => {
    const token = signOfflineLicenseToken(
      {
        licenseId: "lic-001",
        customerId: "cust-ajwaa",
        restaurantSlug: "ajwaarestaurant",
        planCode: "BASIC_CLOUD",
        issuedAt: "2026-12-08T00:00:00.000Z",
        expiresAt: "2027-12-08T00:00:00.000Z",
      },
      secret,
    );

    const ok = verifyOfflineLicenseToken(token, secret, new Date("2027-01-01T00:00:00Z"));
    expect(ok.valid).toBe(true);

    const tampered = verifyOfflineLicenseToken(token + "x", secret, new Date("2027-01-01T00:00:00Z"));
    expect(tampered.valid).toBe(false);

    const expired = verifyOfflineLicenseToken(token, secret, new Date("2028-01-01T00:00:00Z"));
    expect(expired.valid).toBe(false);
  });

  it("exports only finalized bills to TallyPrime Sales Voucher XML", () => {
    const profile = createIndiaGstRegularPreset();
    const calc = calculateBill(
      { lines: [{ lineId: "1", itemName: "Paneer Tikka", quantity: 1, unitPrice: 200, taxGroupId: "GST_5" }] },
      profile,
    );
    const bill: FinalizedBill = {
      id: "b1",
      customerId: "cust-ajwaa",
      restaurantId: "ajwaarestaurant",
      counterId: "C1",
      billNumber: "C1-I-2627-000001",
      documentType: "TAX_INVOICE",
      orderType: "DINE_IN",
      status: "FINALIZED",
      issuedAt: "2026-12-08T12:00:00.000Z",
      cashierName: "Ravi",
      calculation: calc,
      payments: [{ method: "CASH", amount: calc.grandTotal }],
    };

    const xml = exportBillsToTallyXml([bill], "Ajwaa Restaurant");
    expect(xml).toContain("<VOUCHERNUMBER>C1-I-2627-000001</VOUCHERNUMBER>");
    expect(xml).toContain("<LEDGERNAME>CGST 2.5%</LEDGERNAME>");
    expect(xml).toContain("<SVCURRENTCOMPANY>Ajwaa Restaurant</SVCURRENTCOMPANY>");
  });
});
