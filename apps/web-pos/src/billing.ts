import {
  renderAggregatorItemSlip,
  renderThermalReceipt,
  type ThermalPaperWidth,
} from "@yam/domain-core";
import { isAggregator, type ExtendedBill, type RestaurantWorkspace } from "./types";

/** Something to put on paper. Each page becomes its own cut slip. */
export interface PrintSlip {
  title: string;
  pages: string[];
  upiUri?: string;
}

export function tableLabel(o: { tableCode?: string; areaName?: string }): string | undefined {
  if (!o.tableCode) return undefined;
  return o.areaName ? `${o.tableCode} - ${o.areaName}` : o.tableCode;
}

/** Printable text for a bill. Swiggy/Zomato orders print items and order ID only, never prices. */
export function renderBillText(
  workspace: RestaurantWorkspace,
  bill: ExtendedBill,
  width: ThermalPaperWidth,
): string {
  const r = workspace.restaurant;
  if (isAggregator(bill.channel)) {
    return renderAggregatorItemSlip({
      restaurantName: r.name,
      channel: bill.channel,
      externalOrderId: bill.externalOrderId ?? "",
      issuedAt: bill.issuedAt,
      items: bill.calculation.lines.map((l) => ({ name: l.itemName, quantity: l.quantity })),
      width,
    });
  }
  return renderThermalReceipt({
    bill: { ...bill, tableCode: tableLabel(bill) },
    restaurantName: r.name,
    headerLines: r.receiptHeader,
    footerLines: r.receiptFooter,
    taxProfile: r.taxProfile,
    width,
  });
}
