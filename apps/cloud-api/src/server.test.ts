import { describe, expect, it } from "vitest";
import { buildApp } from "./server.js";

describe("Cloud API Tenant Routing & Phase 2 POS Flows", () => {
  it("resolves /pos/ajwaarestaurant/config with scoped cookie path", async () => {
    const app = buildApp();
    const res = await app.inject({ method: "GET", url: "/pos/ajwaarestaurant/config" });
    expect(res.statusCode).toBe(200);
    expect(res.headers["x-cookie-path"]).toBe("/pos/ajwaarestaurant/");
    const body = res.json();
    expect(body.routes.publicUrl).toBe("https://www.yamsolutions.com/pos/ajwaarestaurant");
  });

  it("rejects reserved tenant slugs on /pos/:slug/config", async () => {
    const app = buildApp();
    const res = await app.inject({ method: "GET", url: "/pos/super-admin/config" });
    expect(res.statusCode).toBe(400);
  });

  it("finalizes a bill, voids it with a reason, and updates Z-Report", async () => {
    const app = buildApp();
    const finalizeRes = await app.inject({
      method: "POST",
      url: "/pos/ajwaarestaurant/api/bills/finalize",
      payload: {
        counterCode: "C1",
        orderType: "DINE_IN",
        tableCode: "T1",
        cashierName: "Ravi",
        items: [
          {
            lineId: "l1",
            sku: "PNR-TIKKA",
            name: "Paneer Tikka",
            quantity: 2,
            unitPrice: 240,
            taxGroupId: "GST_5",
            kitchenStation: "TANDOOR",
            kotPrintedQty: 2,
          },
        ],
        payments: [{ method: "UPI", amount: 504 }],
      },
    });
    expect(finalizeRes.statusCode).toBe(200);
    const { bill, receiptText, upiUri } = finalizeRes.json();
    expect(bill.billNumber).toMatch(/^C1-I-\d{4}-000001$/);
    expect(receiptText).toContain("TAX INVOICE");
    expect(upiUri).toContain("upi://pay?");

    const zBefore = (
      await app.inject({ method: "GET", url: "/pos/ajwaarestaurant/api/reports/z-report" })
    ).json();
    expect(zBefore.totalBills).toBe(1);
    expect(zBefore.grandTotalCollected).toBe(504);

    const voidRes = await app.inject({
      method: "POST",
      url: `/pos/ajwaarestaurant/api/bills/${bill.id}/void`,
      payload: { reason: "Duplicate bill", voidedBy: "Owner Admin" },
    });
    expect(voidRes.statusCode).toBe(200);

    const zAfter = (
      await app.inject({ method: "GET", url: "/pos/ajwaarestaurant/api/reports/z-report" })
    ).json();
    expect(zAfter.totalBills).toBe(0);
    expect(zAfter.voidedBills).toBe(1);
  });

  it("approves offline payment with signed license token and executes super-admin hard purge", async () => {
    const app = buildApp();

    // 1. Offline payment submission & approval
    const subRes = await app.inject({
      method: "POST",
      url: "/super-admin/api/offline-payments",
      payload: {
        customerId: "cust-ajwaa",
        restaurantSlug: "ajwaarestaurant",
        planCode: "BASIC_CLOUD",
        amountInr: 4999,
        method: "UPI_UTR",
        referenceNumber: "UTR123456789",
      },
    });
    expect(subRes.statusCode).toBe(201);
    const payment = subRes.json();

    const approveRes = await app.inject({
      method: "POST",
      url: `/super-admin/api/offline-payments/${payment.id}/approve`,
      payload: { validityDays: 365 },
    });
    expect(approveRes.statusCode).toBe(200);
    const approved = approveRes.json();
    expect(approved.status).toBe("APPROVED");
    expect(approved.invoiceNumber).toMatch(/^YAM-SAAS-/);
    expect(approved.licenseToken).toContain(".");

    // 2. Create a bill, preview hard purge, then execute hard purge
    const billRes = await app.inject({
      method: "POST",
      url: "/pos/ajwaarestaurant/api/bills/finalize",
      payload: {
        counterCode: "C1",
        orderType: "TAKEAWAY",
        cashierName: "Ravi",
        items: [
          {
            lineId: "l1",
            sku: "PNR-TIKKA",
            name: "Paneer Tikka",
            quantity: 1,
            unitPrice: 240,
            taxGroupId: "GST_5",
            kitchenStation: "TANDOOR",
            kotPrintedQty: 1,
          },
        ],
        payments: [{ method: "CASH", amount: 252 }],
      },
    });
    const { bill } = billRes.json();

    const preview = (
      await app.inject({
        method: "POST",
        url: "/super-admin/api/purge/preview",
        payload: { restaurantSlug: "ajwaarestaurant", mode: "SINGLE", billIds: [bill.id] },
      })
    ).json();
    expect(preview.matchedCount).toBe(1);
    expect(preview.withinRetentionCount).toBe(1);

    const purgeRes = await app.inject({
      method: "POST",
      url: "/super-admin/api/purge/execute",
      payload: {
        restaurantSlug: "ajwaarestaurant",
        mode: "SINGLE",
        billIds: [bill.id],
        reAuthConfirmed: true,
      },
    });
    expect(purgeRes.statusCode).toBe(200);
    expect(purgeRes.json().purgedCount).toBe(1);

    const zAfter = (
      await app.inject({ method: "GET", url: "/pos/ajwaarestaurant/api/reports/z-report" })
    ).json();
    expect(zAfter.totalBills).toBe(0);
    expect(zAfter.voidedBills).toBe(0);
  });

  it("ingests Swiggy webhook idempotently, auto-accepts, transitions to READY, and reconciles payout", async () => {
    const app = buildApp();
    const webhookPayload = {
      restaurantSlug: "ajwaarestaurant",
      externalOrderId: "SWG-998877",
      customerName: "Priya",
      items: [{ sku: "CHK-BIRYANI", name: "Chicken Dum Biryani", quantity: 1, unitPrice: 360 }],
      subtotal: 360,
      packagingCharge: 20,
      taxAmount: 19,
      grandTotal: 400,
      commissionPercent: 20,
    };

    const first = await app.inject({
      method: "POST",
      url: "/webhooks/aggregators/SWIGGY",
      payload: webhookPayload,
    });
    expect(first.statusCode).toBe(201);
    const { order } = first.json();
    expect(order.status).toBe("CONFIRMED");
    expect(order.autoAccepted).toBe(true);

    // Duplicate webhook must be ignored idempotently
    const dup = await app.inject({
      method: "POST",
      url: "/webhooks/aggregators/SWIGGY",
      payload: webhookPayload,
    });
    expect(dup.statusCode).toBe(200);
    expect(dup.json().duplicate).toBe(true);

    const readyRes = await app.inject({
      method: "POST",
      url: `/pos/ajwaarestaurant/api/live-orders/${order.id}/transition`,
      payload: { nextStatus: "READY" },
    });
    expect(readyRes.statusCode).toBe(200);
    expect(readyRes.json().status).toBe("READY");

    const reconRes = await app.inject({
      method: "POST",
      url: "/pos/ajwaarestaurant/api/reports/aggregator-reconciliation",
      payload: {
        settlements: [{ externalOrderId: "SWG-998877", channel: "SWIGGY", settledAmount: 300 }],
      },
    });
    expect(reconRes.statusCode).toBe(200);
    expect(reconRes.json().underpaidCount).toBe(1);
  });
});
