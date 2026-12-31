import { formatCurrency, getAddedTaxes } from "../tax/engine.js";
import type { CurrencyConfig, TaxProfile } from "../tax/types.js";
import { formatLocalDateTime } from "./business-day.js";
import type { FinalizedBill, KotTicket, OrderCartItem, OrderType } from "./types.js";

export type ThermalPaperWidth = "80mm" | "58mm";

/** Print size chosen in Settings. Bigger letters mean fewer characters per line. */
export type PrintSize = "SMALL" | "NORMAL" | "LARGE" | "XLARGE";

/** A paper width at normal size, or the exact number of characters per line. */
export type SlipWidth = ThermalPaperWidth | number;

const SLIP_COLUMNS: Record<ThermalPaperWidth, Record<PrintSize, number>> = {
  "80mm": { SMALL: 56, NORMAL: 48, LARGE: 38, XLARGE: 30 },
  "58mm": { SMALL: 40, NORMAL: 32, LARGE: 26, XLARGE: 22 },
};

export function getSlipColumns(paper: ThermalPaperWidth, size: PrintSize): number {
  return SLIP_COLUMNS[paper][size];
}

function getColumns(width: SlipWidth): number {
  return typeof width === "number" ? width : getSlipColumns(width, "NORMAL");
}

/** Long text continues on the next line; nothing is ever cut off. */
function centerLine(text: string, cols: number): string {
  if (text.length <= cols) return " ".repeat(Math.floor((cols - text.length) / 2)) + text;
  return wrapText(text, cols)
    .map((l) => centerLine(l, cols))
    .join("\n");
}

function leftRight(left: string, right: string, cols: number): string {
  if (left.length + 1 + right.length <= cols) {
    return `${left}${" ".repeat(cols - left.length - right.length)}${right}`;
  }
  const room = cols - right.length - 1;
  // Too narrow to sit side by side without splitting a word: the right part gets its own line
  if (left.split(/\s+/).some((word) => word.length > room)) {
    return [...wrapText(left, cols), " ".repeat(Math.max(0, cols - right.length)) + right].join("\n");
  }
  const [first, ...rest] = wrapText(left, room);
  return [`${first}${" ".repeat(Math.max(1, cols - first.length - right.length))}${right}`, ...rest].join("\n");
}

function wrapText(text: string, cols: number): string[] {
  const out: string[] = [];
  for (const raw of text.split("\n")) {
    let line = "";
    for (let word of raw.trim().split(/\s+/)) {
      while (word.length > cols) {
        if (line) out.push(line);
        out.push(word.slice(0, cols));
        word = word.slice(cols);
        line = "";
      }
      if (line && line.length + 1 + word.length > cols) {
        out.push(line);
        line = word;
      } else {
        line = line ? `${line} ${word}` : word;
      }
    }
    if (line) out.push(line);
  }
  return out;
}

/**
 * Generates station-wise delta KOT tickets from a cart (only newly added or reduced items).
 */
export function buildDeltaKots(params: {
  items: OrderCartItem[];
  orderType: OrderType;
  tableCode?: string;
  nextKotNumber: number;
  nowIso?: string;
}): KotTicket[] {
  const byStation = new Map<string, KotTicket["items"]>();
  for (const item of params.items) {
    const delta = item.quantity - item.kotPrintedQty;
    if (delta === 0) continue;
    const list = byStation.get(item.kitchenStation) ?? [];
    list.push({
      name: item.name,
      deltaQty: delta,
      kitchenNote: item.kitchenNote,
    });
    byStation.set(item.kitchenStation, list);
  }

  let kotNum = params.nextKotNumber;
  const createdAt = params.nowIso ?? new Date().toISOString();
  const tickets: KotTicket[] = [];

  for (const [station, stationItems] of byStation.entries()) {
    tickets.push({
      kotId: `kot-${kotNum}-${station}`,
      kotNumber: kotNum,
      station,
      orderType: params.orderType,
      tableCode: params.tableCode,
      createdAt,
      items: stationItems,
    });
    kotNum += 1;
  }

  return tickets;
}

/**
 * Renders an 80mm or 58mm thermal KOT slip.
 */
export function renderKotSlip(kot: KotTicket, width: SlipWidth = "80mm"): string {
  const cols = getColumns(width);
  const divider = "-".repeat(cols);
  const typeLabel = kot.channel
    ? `${kot.channel}${kot.externalOrderId ? ` #${kot.externalOrderId}` : ""}`
    : `${kot.orderType}${kot.tableCode ? ` (${kot.tableCode})` : ""}`;
  const lines: string[] = [
    centerLine(`*** KOT #${kot.kotNumber} [${kot.station}] ***`, cols),
    leftRight(`Type: ${typeLabel}`, formatLocalDateTime(kot.createdAt).slice(11), cols),
    divider,
  ];

  for (const item of kot.items) {
    const prefix = item.deltaQty > 0 ? `+${item.deltaQty}` : `${item.deltaQty} (CANCEL)`;
    lines.push(leftRight(item.name, prefix, cols));
    if (item.kitchenNote) {
      lines.push(...wrapText(`Note: ${item.kitchenNote}`, cols - 2).map((l) => `  ${l}`));
    }
  }

  lines.push(divider);
  return lines.join("\n");
}

/**
 * Renders an 80mm or 58mm thermal receipt (Rule 46 Tax Invoice or Composition Bill of Supply).
 */
export function renderThermalReceipt(params: {
  bill: FinalizedBill;
  restaurantName: string;
  headerLines?: string[];
  footerLines?: string[];
  taxProfile: TaxProfile;
  width?: SlipWidth;
  /** Print the date without the time */
  hideTime?: boolean;
}): string {
  const cols = getColumns(params.width ?? "80mm");
  const divider = "-".repeat(cols);
  const { bill, taxProfile } = params;
  const calc = bill.calculation;
  const fmt = (n: number) => formatCurrency(n, taxProfile.currency);

  const lines: string[] = [];
  lines.push(centerLine(params.restaurantName.toUpperCase(), cols));
  for (const h of params.headerLines ?? []) {
    lines.push(centerLine(h, cols));
  }
  if (taxProfile.taxRegistrationNumber) {
    lines.push(centerLine(`GSTIN/Tax ID: ${taxProfile.taxRegistrationNumber}`, cols));
  }
  if (taxProfile.fssaiNumber) {
    lines.push(centerLine(`FSSAI: ${taxProfile.fssaiNumber}`, cols));
  }

  const addedTaxes = getAddedTaxes(calc);
  // Every price already contains its GST (or is MRP): print items and one total, nothing about tax.
  const singleTotal = calc.documentType === "TAX_INVOICE" && addedTaxes.length === 0;

  const docTitle = singleTotal
    ? "BILL"
    : calc.documentType === "BILL_OF_SUPPLY"
      ? "BILL OF SUPPLY"
      : calc.documentType === "TAX_INVOICE"
        ? "TAX INVOICE"
        : "RECEIPT";
  lines.push(divider);
  lines.push(centerLine(docTitle, cols));
  if (calc.mandatoryHeaderNote) {
    lines.push(centerLine(calc.mandatoryHeaderNote, cols));
  }
  if (bill.status === "VOIDED") {
    lines.push(centerLine(`*** VOIDED: ${bill.voidReason ?? "Cancelled"} ***`, cols));
  }
  lines.push(divider);

  const issued = formatLocalDateTime(bill.issuedAt);
  lines.push(leftRight(`Bill: ${bill.billNumber}`, params.hideTime ? issued.slice(0, 10) : issued, cols));
  lines.push(
    leftRight(
      `${bill.orderType}${bill.tableCode ? ` / ${bill.tableCode}` : ""}`,
      `Cashier: ${bill.cashierName}`,
      cols,
    ),
  );
  lines.push(divider);
  lines.push(leftRight("Item (Qty x Rate)", "Amt", cols));
  lines.push(divider);

  for (const line of calc.lines) {
    lines.push(leftRight(`${line.itemName}`, fmt(line.grossAmount), cols));
    const detail = `  ${line.quantity} x ${fmt(line.unitPrice)}${line.hsnOrSac && !singleTotal ? ` [SAC:${line.hsnOrSac}]` : ""}`;
    lines.push(...(detail.length > cols ? wrapText(detail, cols) : [detail]));
  }

  lines.push(divider);
  if (!singleTotal) lines.push(leftRight("Subtotal", fmt(calc.subtotal), cols));
  if (calc.totalDiscount > 0) {
    lines.push(leftRight("Discount", `-${fmt(calc.totalDiscount)}`, cols));
  }
  if (calc.serviceCharge > 0) {
    lines.push(leftRight("Service Charge", fmt(calc.serviceCharge), cols));
  }
  for (const tax of addedTaxes) {
    lines.push(leftRight(`${tax.name} (${tax.ratePercent}%)`, fmt(tax.amount), cols));
  }
  if (calc.roundOff !== 0 && !singleTotal) {
    lines.push(leftRight("Round Off", fmt(calc.roundOff), cols));
  }
  if (!singleTotal || calc.totalDiscount > 0 || calc.serviceCharge > 0) lines.push(divider);
  lines.push(leftRight(singleTotal ? "TOTAL" : "GRAND TOTAL", fmt(calc.grandTotal), cols));
  lines.push(divider);

  for (const p of bill.payments) {
    // The receiving UPI account stays in the reports and is never printed for the customer
    if (p.method === "CREDIT_TAB") {
      lines.push(leftRight("CREDIT (PENDING)", fmt(p.amount), cols));
    } else {
      lines.push(leftRight(`Paid (${p.method})`, fmt(p.amount), cols));
    }
  }

  if (bill.creditCustomer) {
    lines.push(`Customer: ${bill.creditCustomer.name}`);
    lines.push(`Phone: ${bill.creditCustomer.phone}`);
  }

  if (bill.delivery) {
    lines.push(divider);
    lines.push("DELIVER TO:");
    if (bill.delivery.name) lines.push(...wrapText(bill.delivery.name, cols));
    if (bill.delivery.phone) lines.push(`Phone: ${bill.delivery.phone}`);
    lines.push(...wrapText(bill.delivery.address, cols));
  }

  if (params.footerLines && params.footerLines.length > 0) {
    lines.push(divider);
    for (const f of params.footerLines) {
      lines.push(centerLine(f, cols));
    }
  }

  return lines.join("\n");
}

/** Item slip for manually entered Swiggy/Zomato orders: order ID and quantities, never prices. */
export function renderAggregatorItemSlip(params: {
  restaurantName: string;
  channel: string;
  externalOrderId: string;
  issuedAt: string;
  items: Array<{ name: string; quantity: number }>;
  width?: SlipWidth;
  hideTime?: boolean;
}): string {
  const cols = getColumns(params.width ?? "80mm");
  const divider = "-".repeat(cols);
  return [
    centerLine(params.restaurantName.toUpperCase(), cols),
    divider,
    centerLine(`${params.channel} ORDER`, cols),
    centerLine(`#${params.externalOrderId}`, cols),
    centerLine(formatLocalDateTime(params.issuedAt).slice(0, params.hideTime ? 10 : undefined), cols),
    divider,
    ...params.items.map((i) => leftRight(i.name, `x ${i.quantity}`, cols)),
    divider,
  ].join("\n");
}

/**
 * Renders an 80mm or 58mm thermal Parcel Bag Slip for Swiggy/Zomato/ONDC orders.
 * Includes FSSAI, large Order ID for rider matching, items, notes, packaging, and Sec 9(5) notice.
 */
export function renderAggregatorParcelSlip(params: {
  restaurantName: string;
  headerLines?: string[];
  fssaiNumber?: string;
  gstin?: string;
  channel: string;
  externalOrderId: string;
  kotNumbers?: number[];
  receivedAt: string;
  hideTime?: boolean;
  customerName?: string;
  customerPhone?: string;
  instructions?: string;
  items: Array<{ name: string; quantity: number; unitPrice: number; note?: string }>;
  subtotal: number;
  packagingCharge?: number;
  grandTotal: number;
  currency?: CurrencyConfig;
  width?: SlipWidth;
}): string {
  const cols = getColumns(params.width ?? "80mm");
  const divider = "-".repeat(cols);
  const eqDivider = "=".repeat(cols);
  const defaultCurrency: CurrencyConfig = {
    code: "INR",
    symbol: "₹",
    decimals: 2,
    grouping: "INDIAN",
    roundingMode: "NEAREST_1",
  };
  const fmt = (n: number) => formatCurrency(n, params.currency ?? defaultCurrency);

  const lines: string[] = [];
  lines.push(centerLine(params.restaurantName.toUpperCase(), cols));
  for (const h of params.headerLines ?? []) {
    lines.push(centerLine(h, cols));
  }
  if (params.fssaiNumber) {
    lines.push(centerLine(`FSSAI Lic. No: ${params.fssaiNumber}`, cols));
  }
  if (params.gstin) {
    lines.push(centerLine(`GSTIN: ${params.gstin}`, cols));
  }
  lines.push(eqDivider);
  lines.push(centerLine(`*** ${params.channel.toUpperCase()} ORDER ***`, cols));
  lines.push(centerLine(`ORDER ID: #${params.externalOrderId}`, cols));
  if (params.kotNumbers && params.kotNumbers.length > 0) {
    lines.push(centerLine(`KOT: #${params.kotNumbers.join(", #")}`, cols));
  }
  lines.push(leftRight("Date/Time:", formatLocalDateTime(params.receivedAt).slice(0, params.hideTime ? 10 : undefined), cols));
  lines.push(eqDivider);

  for (const item of params.items) {
    lines.push(leftRight(`${item.quantity} x ${item.name}`, fmt(item.unitPrice * item.quantity), cols));
    if (item.note) {
      lines.push(`   Note: ${item.note}`);
    }
  }

  lines.push(divider);
  lines.push(leftRight("Item Subtotal", fmt(params.subtotal), cols));
  if (params.packagingCharge && params.packagingCharge > 0) {
    lines.push(leftRight("Packaging Charge", fmt(params.packagingCharge), cols));
  }
  lines.push(leftRight("ORDER TOTAL", fmt(params.grandTotal), cols));
  lines.push(centerLine(`PREPAID VIA ${params.channel.toUpperCase()}`, cols));
  lines.push(centerLine("Tax Invoice issued by platform u/s 9(5)", cols));

  if (params.customerName || params.customerPhone) {
    lines.push(divider);
    if (params.customerName) lines.push(`Customer: ${params.customerName}`);
    if (params.customerPhone) lines.push(`Phone: ${params.customerPhone}`);
  }
  if (params.instructions) {
    lines.push(divider);
    lines.push(`Instructions: ${params.instructions}`);
  }

  lines.push(divider);
  lines.push(centerLine("Verify Order ID with Rider before handoff", cols));
  return lines.join("\n");
}
