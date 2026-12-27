import type {
  CreditSettlement,
  DailyExpense,
  ExpenseCategory,
  ExpensePaymentMode,
  FinalizedBill,
  PaymentMethod,
} from "./types.js";

export interface UpiAccountSummary {
  upiAccountId: string;
  alias: string;
  provider: string;
  upiId: string;
  bankName: string;
  count: number;
  amount: number;
}

export interface ZReportSummary {
  totalBills: number;
  /** Swiggy/Zomato orders: counted, but their value is never part of any amount below */
  aggregatorOrders: number;
  voidedBills: number;
  grossSales: number;
  totalDiscounts: number;
  netTaxableSales: number;
  totalTaxCollected: number;
  /** Value (before GST) of items GST is payable on */
  gstTaxableSales: number;
  /** Items sold with no GST payable, e.g. MRP water bottles and cold drinks */
  nonGstSales: number;
  grandTotalCollected: number;
  paymentBreakdown: Record<PaymentMethod, number>;
  upiAccountBreakdown: UpiAccountSummary[];
  creditRecoveriesTotal: number;
  creditRecoveriesByMode: Record<"CASH" | "UPI" | "CARD", number>;
  stationSalesBreakdown: Array<{ station: string; itemQty: number; revenue: number }>;
  counterSalesBreakdown: Array<{ counterId: string; billCount: number; revenue: number }>;
  taxBreakdown: Array<{ code: string; ratePercent: number; amount: number }>;
  topItems: Array<{ itemName: string; quantity: number; revenue: number }>;
}

export interface ExpenseReportSummary {
  totalExpenses: number;
  expenseCount: number;
  byCategory: Array<{ category: ExpenseCategory; count: number; amount: number }>;
  byVendor: Array<{ vendorName: string; count: number; amount: number }>;
  byPaymentMode: Record<ExpensePaymentMode, number>;
}

function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

/**
 * Generates Day-End Z-Report, Payment-Mode Breakup, UPI Account Breakup, Credit Recoveries, GST Tax Summary, and Top Items.
 * Excludes VOIDED bills from revenue totals while reporting void count separately.
 */
export function generateZReport(
  bills: FinalizedBill[],
  creditSettlements: CreditSettlement[] = [],
): ZReportSummary {
  const paymentBreakdown: Record<PaymentMethod, number> = {
    CASH: 0,
    UPI: 0,
    CARD: 0,
    CREDIT_TAB: 0,
    AGGREGATOR_SETTLEMENT: 0,
  };

  const creditRecoveriesByMode: Record<"CASH" | "UPI" | "CARD", number> = {
    CASH: 0,
    UPI: 0,
    CARD: 0,
  };
  let creditRecoveriesTotal = 0;

  const upiMap = new Map<string, UpiAccountSummary>();
  const taxMap = new Map<string, { code: string; ratePercent: number; amount: number }>();
  const itemMap = new Map<string, { itemName: string; quantity: number; revenue: number }>();
  const stationMap = new Map<string, { station: string; itemQty: number; revenue: number }>();
  const counterMap = new Map<string, { counterId: string; billCount: number; revenue: number }>();

  let aggregatorOrders = 0;
  let gstTaxableSales = 0;
  let nonGstSales = 0;
  let totalBills = 0;
  let voidedBills = 0;
  let grossSales = 0;
  let totalDiscounts = 0;
  let netTaxableSales = 0;
  let totalTaxCollected = 0;
  let grandTotalCollected = 0;

  function addUpiEntry(params: {
    upiAccountId?: string;
    upiAlias?: string;
    upiProvider?: string;
    upiId?: string;
    upiBankName?: string;
    amount: number;
  }) {
    const key = params.upiAccountId || params.upiId || "unassigned";
    const existing = upiMap.get(key);
    if (existing) {
      existing.count += 1;
      existing.amount = round2(existing.amount + params.amount);
    } else {
      upiMap.set(key, {
        upiAccountId: key,
        alias: params.upiAlias || "Default / Unassigned UPI",
        provider: params.upiProvider || "UPI",
        upiId: params.upiId || "—",
        bankName: params.upiBankName || "—",
        count: 1,
        amount: round2(params.amount),
      });
    }
  }

  for (const bill of bills) {
    if (bill.status === "VOIDED") {
      voidedBills += 1;
      continue;
    }

    totalBills += 1;

    if (bill.payments.length > 0 && bill.payments.every((p) => p.method === "AGGREGATOR_SETTLEMENT")) {
      aggregatorOrders += 1;
      for (const line of bill.calculation.lines) {
        const item = itemMap.get(line.itemName);
        if (item) item.quantity += line.quantity;
        else itemMap.set(line.itemName, { itemName: line.itemName, quantity: line.quantity, revenue: 0 });
        const station = (line.kitchenStation || "MAIN").toUpperCase();
        const st = stationMap.get(station);
        if (st) st.itemQty += line.quantity;
        else stationMap.set(station, { station, itemQty: line.quantity, revenue: 0 });
      }
      continue;
    }

    grossSales = round2(grossSales + bill.calculation.subtotal);
    totalDiscounts = round2(totalDiscounts + bill.calculation.totalDiscount);
    netTaxableSales = round2(netTaxableSales + bill.calculation.taxableValue);
    totalTaxCollected = round2(totalTaxCollected + bill.calculation.totalTax);
    grandTotalCollected = round2(grandTotalCollected + bill.calculation.grandTotal);

    const cKey = bill.counterId || "C1";
    const existingCounter = counterMap.get(cKey);
    if (existingCounter) {
      existingCounter.billCount += 1;
      existingCounter.revenue = round2(existingCounter.revenue + bill.calculation.grandTotal);
    } else {
      counterMap.set(cKey, {
        counterId: cKey,
        billCount: 1,
        revenue: round2(bill.calculation.grandTotal),
      });
    }

    for (const p of bill.payments) {
      paymentBreakdown[p.method] = round2(paymentBreakdown[p.method] + p.amount);
      if (p.method === "UPI") {
        addUpiEntry({
          upiAccountId: p.upiAccountId,
          upiAlias: p.upiAlias,
          upiProvider: p.upiProvider,
          upiId: p.upiId,
          upiBankName: p.upiBankName,
          amount: p.amount,
        });
      }
    }

    for (const t of bill.calculation.taxBreakdown) {
      const key = `${t.code}:${t.ratePercent}`;
      const existing = taxMap.get(key);
      if (existing) {
        existing.amount = round2(existing.amount + t.amount);
      } else {
        taxMap.set(key, { code: t.code, ratePercent: t.ratePercent, amount: t.amount });
      }
    }

    for (const line of bill.calculation.lines) {
      if (line.taxAmount > 0) gstTaxableSales = round2(gstTaxableSales + line.taxableValue);
      else nonGstSales = round2(nonGstSales + line.taxableValue);

      const existing = itemMap.get(line.itemName);
      if (existing) {
        existing.quantity += line.quantity;
        existing.revenue = round2(existing.revenue + line.lineTotal);
      } else {
        itemMap.set(line.itemName, {
          itemName: line.itemName,
          quantity: line.quantity,
          revenue: line.lineTotal,
        });
      }

      const stKey = (line.kitchenStation || "MAIN").toUpperCase();
      const existingStation = stationMap.get(stKey);
      if (existingStation) {
        existingStation.itemQty += line.quantity;
        existingStation.revenue = round2(existingStation.revenue + line.lineTotal);
      } else {
        stationMap.set(stKey, {
          station: stKey,
          itemQty: line.quantity,
          revenue: round2(line.lineTotal),
        });
      }
    }
  }

  for (const s of creditSettlements) {
    creditRecoveriesTotal = round2(creditRecoveriesTotal + s.amount);
    creditRecoveriesByMode[s.method] = round2(creditRecoveriesByMode[s.method] + s.amount);
    if (s.method === "UPI") {
      addUpiEntry({
        upiAccountId: s.upiAccountId,
        upiAlias: s.upiAlias,
        upiProvider: s.upiProvider,
        upiId: s.upiId,
        upiBankName: s.upiBankName,
        amount: s.amount,
      });
    }
  }

  const topItems = Array.from(itemMap.values()).sort((a, b) => b.revenue - a.revenue);
  const upiAccountBreakdown = Array.from(upiMap.values()).sort((a, b) => b.amount - a.amount);
  const stationSalesBreakdown = Array.from(stationMap.values()).sort((a, b) => b.revenue - a.revenue);
  const counterSalesBreakdown = Array.from(counterMap.values()).sort((a, b) => b.revenue - a.revenue);

  return {
    totalBills,
    aggregatorOrders,
    voidedBills,
    grossSales,
    totalDiscounts,
    netTaxableSales,
    totalTaxCollected,
    gstTaxableSales,
    nonGstSales,
    grandTotalCollected,
    paymentBreakdown,
    upiAccountBreakdown,
    creditRecoveriesTotal,
    creditRecoveriesByMode,
    stationSalesBreakdown,
    counterSalesBreakdown,
    taxBreakdown: Array.from(taxMap.values()),
    topItems,
  };
}

/**
 * Aggregates Daily Expenses by category and payment mode for a given window.
 */
export function generateExpenseReport(expenses: DailyExpense[]): ExpenseReportSummary {
  const byPaymentMode: Record<ExpensePaymentMode, number> = {
    CASH: 0,
    UPI: 0,
    CARD: 0,
    BANK_TRANSFER: 0,
  };
  const catMap = new Map<ExpenseCategory, { category: ExpenseCategory; count: number; amount: number }>();
  const vendorMap = new Map<string, { vendorName: string; count: number; amount: number }>();
  let totalExpenses = 0;

  for (const exp of expenses) {
    totalExpenses = round2(totalExpenses + exp.amount);
    byPaymentMode[exp.paymentMode] = round2(byPaymentMode[exp.paymentMode] + exp.amount);
    const existing = catMap.get(exp.category);
    if (existing) {
      existing.count += 1;
      existing.amount = round2(existing.amount + exp.amount);
    } else {
      catMap.set(exp.category, { category: exp.category, count: 1, amount: round2(exp.amount) });
    }

    const vName = exp.vendorOrStaffName?.trim();
    if (vName) {
      const existingV = vendorMap.get(vName.toLowerCase());
      if (existingV) {
        existingV.count += 1;
        existingV.amount = round2(existingV.amount + exp.amount);
      } else {
        vendorMap.set(vName.toLowerCase(), { vendorName: vName, count: 1, amount: round2(exp.amount) });
      }
    }
  }

  return {
    totalExpenses,
    expenseCount: expenses.length,
    byCategory: Array.from(catMap.values()).sort((a, b) => b.amount - a.amount),
    byVendor: Array.from(vendorMap.values()).sort((a, b) => b.amount - a.amount),
    byPaymentMode,
  };
}
