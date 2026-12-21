import type { InvoiceDocumentType } from "../tax/types.js";

export type OutboxEntityType =
  | "BILL"
  | "KOT"
  | "MENU_ITEM"
  | "SHIFT"
  | "PURGE_ACK";

export type OutboxOperation = "UPSERT" | "VOID" | "HARD_PURGE";

export interface OutboxEvent<TPayload = Record<string, unknown>> {
  eventId: string;
  customerId: string;
  restaurantId: string;
  counterId: string;
  entityType: OutboxEntityType;
  entityId: string;
  operation: OutboxOperation;
  payload: TPayload;
  createdAt: string;
  syncedAt?: string;
}

/**
 * Generates Indian financial-year code (Apr–Mar), e.g., "2627".
 */
export function getIndianFinancialYearCode(date: Date): string {
  const year = date.getUTCFullYear();
  const month = date.getUTCMonth() + 1; // 1..12
  const startYear = month >= 4 ? year : year - 1;
  const endYear = startYear + 1;
  return `${String(startYear).slice(-2)}${String(endYear).slice(-2)}`;
}

/**
 * Formats a per-counter consecutive bill number (<= 16 chars for GST Rule 46 compliance).
 * Uses a separate tag for BILL_OF_SUPPLY ("B") vs TAX_INVOICE ("I").
 * Example: "C1-I-2627-000042" (16 chars, up to 999,999 bills/counter/FY).
 */
export function formatCounterBillNumber(params: {
  counterPrefix: string; // e.g. "C1", "C2" (max 2 chars for 6-digit seq)
  documentType: InvoiceDocumentType;
  financialYearCode: string; // e.g. "2627"
  sequence: number;
}): string {
  const docTag = params.documentType === "BILL_OF_SUPPLY" ? "B" : "I";
  const seqStr = String(params.sequence).padStart(6, "0");
  const raw = `${params.counterPrefix}-${docTag}-${params.financialYearCode}-${seqStr}`;
  if (raw.length > 16) {
    throw new Error(
      `Bill number "${raw}" exceeds GST 16-character limit (length ${raw.length}). Shorten counterPrefix.`,
    );
  }
  return raw;
}
