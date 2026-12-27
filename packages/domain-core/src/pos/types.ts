import type { BillCalculationResult, InvoiceDocumentType } from "../tax/types.js";

export type OrderType = "DINE_IN" | "TAKEAWAY" | "COUNTER_TOKEN" | "DELIVERY";

export type TableStatus = "BLANK" | "RUNNING" | "KOT_PRINTED" | "BILL_PRINTED";

export type PaymentMethod = "CASH" | "UPI" | "CARD" | "CREDIT_TAB" | "AGGREGATOR_SETTLEMENT";

export type StaffRole = "OWNER" | "MANAGER" | "CASHIER" | "CAPTAIN" | "KITCHEN";

export interface StaffMember {
  id: string;
  name: string;
  role: StaffRole;
  pin: string; // 4-digit counter PIN
  active: boolean;
}

export interface TableReservation {
  id: string;
  guestName: string;
  phone: string;
  partySize: number;
  tableCode?: string;
  timeSlot: string;
  status: "BOOKED" | "SEATED" | "WAITLIST" | "CANCELLED";
}

export interface StationConfig {
  code: string; // e.g. "MAIN", "SHAWARMA", "TANDOOR"
  name: string; // e.g. "Main Kitchen", "Shawarma Counter"
  /** If true, KOTs appear on Kitchen Display System; if false, manual/printed slip only */
  sendToKds: boolean;
}

export interface OrderCartItem {
  lineId: string;
  sku: string;
  name: string;
  quantity: number;
  unitPrice: number;
  taxGroupId?: string;
  hsnOrSac?: string;
  isMrp?: boolean;
  kitchenStation: string;
  kitchenNote?: string;
  discountAmount?: number;
  kotPrintedQty: number; // tracks delta KOTs
}

export interface KotTicket {
  kotId: string;
  kotNumber: number;
  station: string;
  orderType: OrderType;
  channel?: string;
  externalOrderId?: string;
  tableCode?: string;
  createdAt: string;
  items: Array<{
    name: string;
    deltaQty: number; // positive = add, negative = cancel
    kitchenNote?: string;
  }>;
}

export interface UpiAccount {
  id: string;
  alias: string; // e.g. "Counter 1 PhonePe", "Owner GPay"
  provider: string; // e.g. "PhonePe", "Google Pay", "Paytm", "BharatPe"
  upiId: string; // e.g. "ajwaa@ybl"
  bankName: string; // e.g. "HDFC Bank"
  active: boolean;
}

export interface CreditCustomerInfo {
  name: string;
  phone: string;
}

export interface CreditSettlement {
  id: string;
  billId: string;
  billNumber: string;
  outletSlug?: string;
  customerName: string;
  customerPhone: string;
  amount: number;
  method: "CASH" | "UPI" | "CARD";
  paidAt: string; // ISO timestamp of the day payment was received
  receivedBy: string;
  note?: string;
  upiAccountId?: string;
  upiAlias?: string;
  upiId?: string;
  upiProvider?: string;
  upiBankName?: string;
}

export type DefaultExpenseCategory =
  | "OIL"
  | "CHICKEN"
  | "MUTTON"
  | "VEGETABLES"
  | "GROCERY"
  | "RENT"
  | "ELECTRICITY"
  | "INTERNET"
  | "UTENSILS"
  | "MAINTENANCE"
  | "NEW_PRODUCT"
  | "STAFF_SALARY"
  | "STAFF_ADVANCE"
  | "STAFF_INCENTIVE"
  | "STAFF_TARGET_BONUS"
  | "STAFF_FESTIVAL_BONUS"
  | "OTHER";

/** Built-in category key or custom category ID/name added by the restaurant */
export type ExpenseCategory = DefaultExpenseCategory | (string & {});

export const EXPENSE_CATEGORY_LABELS: Record<DefaultExpenseCategory, string> = {
  OIL: "Oil & Ghee",
  CHICKEN: "Chicken",
  MUTTON: "Mutton",
  VEGETABLES: "Vegetables & Fruits",
  GROCERY: "Groceries & Spices",
  RENT: "Rent",
  ELECTRICITY: "Electricity",
  INTERNET: "Internet",
  UTENSILS: "Utensils",
  MAINTENANCE: "Maintenance",
  NEW_PRODUCT: "New Product / Equipment",
  STAFF_SALARY: "Staff Salary",
  STAFF_ADVANCE: "Staff Advance Payment",
  STAFF_INCENTIVE: "Staff Incentive",
  STAFF_TARGET_BONUS: "Daily Sales Target Bonus",
  STAFF_FESTIVAL_BONUS: "Festival / Occasion Bonus",
  OTHER: "Other Expense",
};

export interface CustomExpenseCategory {
  id: string;
  name: string;
}

export interface ExpenseVendor {
  id: string;
  name: string; // e.g. "Raju Chicken"
  phone?: string;
  defaultCategory?: ExpenseCategory;
}

export function getExpenseCategoryLabel(
  category: string,
  customCategories: CustomExpenseCategory[] = [],
): string {
  if (category in EXPENSE_CATEGORY_LABELS) {
    return EXPENSE_CATEGORY_LABELS[category as DefaultExpenseCategory];
  }
  const found = customCategories.find((c) => c.id === category || c.name === category);
  return found ? found.name : category;
}

export type ExpensePaymentMode = "CASH" | "UPI" | "CARD" | "BANK_TRANSFER";

export interface DailyExpense {
  id: string;
  outletSlug?: string;
  category: ExpenseCategory;
  description: string;
  amount: number;
  paymentMode: ExpensePaymentMode;
  upiAccountId?: string;
  upiAlias?: string;
  vendorId?: string;
  vendorOrStaffName?: string;
  expenseAt: string; // ISO timestamp
  recordedBy: string;
}

export interface PaymentTender {
  method: PaymentMethod;
  amount: number;
  reference?: string; // UPI UTR / Card last-4
  upiAccountId?: string;
  upiAlias?: string;
  upiId?: string;
  upiProvider?: string;
  upiBankName?: string;
}

export interface FinalizedBill {
  id: string;
  customerId: string;
  restaurantId: string;
  counterId: string;
  billNumber: string;
  documentType: InvoiceDocumentType;
  orderType: OrderType;
  tableCode?: string;
  status: "FINALIZED" | "VOIDED";
  voidReason?: string;
  voidedBy?: string;
  issuedAt: string;
  cashierName: string;
  calculation: BillCalculationResult;
  payments: PaymentTender[];
  creditCustomer?: CreditCustomerInfo;
  creditStatus?: "PENDING" | "PARTIAL" | "SETTLED";
  creditPaidAmount?: number;
  /** Printed on delivery bills so the rider can reach the customer */
  delivery?: DeliveryInfo;
}

export interface DeliveryInfo {
  name: string;
  phone: string;
  address: string;
}

export interface CashShift {
  id: string;
  counterId: string;
  openedBy: string;
  openedAt: string;
  openingFloat: number;
  closedAt?: string;
  closingCashCounted?: number;
}
