import {
  getBillDateCode,
  isTimeOfDayInWindow,
  renderAggregatorItemSlip,
  renderKotSlip,
  renderThermalReceipt,
  type KotTicket,
} from "@yam/domain-core";
import { makePage, type PrintPage } from "./printing";
import { isAggregator, type ExtendedBill, type RestaurantWorkspace } from "./types";

export function tableLabel(o: { tableCode?: string; areaName?: string }): string | undefined {
  if (!o.tableCode) return undefined;
  return o.areaName ? `${o.tableCode} - ${o.areaName}` : o.tableCode;
}

/** For audit entries, e.g. "2 x Tea, 1 x Dosa" */
export function describeItems(items: Array<{ name: string; quantity: number }>): string {
  return items
    .filter((i) => i.quantity > 0)
    .map((i) => `${i.quantity} x ${i.name}`)
    .join(", ");
}

/** Asks for a reason. Returns null when the user backs out or leaves it empty. */
export function askReason(message: string): string | null {
  const answer = window.prompt(message);
  if (answer === null) return null;
  if (!answer.trim()) {
    alert("A reason is required. Nothing was changed.");
    return null;
  }
  return answer.trim();
}

/** KOT numbers restart at 1 every business day. */
export function nextKot(workspace: RestaurantWorkspace, now: Date = new Date()): { date: string; number: number } {
  const date = getBillDateCode(now, workspace.restaurant.businessDayCutoffHour ?? 5);
  return { date, number: workspace.kotDate === date ? workspace.kotSeq : 1 };
}

/** The owner can leave the time off receipts made between certain hours. */
export function hidesTime(workspace: RestaurantWorkspace, issuedAt: string): boolean {
  const s = workspace.restaurant.printSettings;
  return s.hideTimeEnabled && isTimeOfDayInWindow(issuedAt, s.hideTimeFrom, s.hideTimeTo);
}

/** Printable bill. Swiggy/Zomato orders print items and order ID only, never prices. */
export function billPage(workspace: RestaurantWorkspace, bill: ExtendedBill): PrintPage {
  const r = workspace.restaurant;
  const hideTime = hidesTime(workspace, bill.issuedAt);
  return makePage(workspace, "BILL", (width) =>
    isAggregator(bill.channel)
      ? renderAggregatorItemSlip({
          restaurantName: r.name,
          channel: bill.channel,
          externalOrderId: bill.externalOrderId ?? "",
          issuedAt: bill.issuedAt,
          items: bill.calculation.lines.map((l) => ({ name: l.itemName, quantity: l.quantity })),
          width,
          hideTime,
        })
      : renderThermalReceipt({
          bill: { ...bill, tableCode: tableLabel(bill) },
          restaurantName: r.name,
          headerLines: r.receiptHeader,
          footerLines: r.receiptFooter,
          taxProfile: r.taxProfile,
          width,
          hideTime,
        }),
  );
}

export function kotPage(workspace: RestaurantWorkspace, kot: KotTicket): PrintPage {
  return makePage(workspace, "KOT", (width) => renderKotSlip(kot, width), kot.station);
}
