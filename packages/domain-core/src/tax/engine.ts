import {
  COMPOSITION_DECLARATION,
  type BillCalculationInput,
  type BillCalculationResult,
  type BillRoundingMode,
  type CalculatedBillLine,
  type CurrencyConfig,
  type InvoiceDocumentType,
  type TaxComponentAmount,
  type TaxGroup,
  type TaxProfile,
} from "./types.js";

function roundTo(value: number, decimals: number): number {
  const factor = Math.pow(10, decimals);
  return Math.round((value + Number.EPSILON) * factor) / factor;
}

export function applyBillRounding(amount: number, mode: BillRoundingMode, decimals: number): {
  grandTotal: number;
  roundOff: number;
} {
  const precise = roundTo(amount, decimals);
  let grandTotal = precise;
  if (mode === "NEAREST_1") {
    grandTotal = Math.round(precise);
  } else if (mode === "NEAREST_0_05") {
    grandTotal = roundTo(Math.round(precise * 20) / 20, decimals);
  }
  const roundOff = roundTo(grandTotal - precise, decimals);
  return { grandTotal, roundOff };
}

/**
 * Formats a monetary value using either Indian (1,00,000.00) or International (100,000.00) grouping.
 */
export function formatCurrency(amount: number, currency: CurrencyConfig): string {
  const negative = amount < 0;
  const abs = Math.abs(roundTo(amount, currency.decimals));
  const fixed = abs.toFixed(currency.decimals);
  const [intPart, decPart] = fixed.split(".");

  let groupedInt = intPart;
  if (currency.grouping === "INDIAN") {
    if (intPart.length > 3) {
      const lastThree = intPart.slice(-3);
      const rest = intPart.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ",");
      groupedInt = `${rest},${lastThree}`;
    }
  } else {
    groupedInt = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  }

  const formattedNumber = decPart !== undefined ? `${groupedInt}.${decPart}` : groupedInt;
  return `${negative ? "-" : ""}${currency.symbol}${formattedNumber}`;
}

function resolveDocumentMeta(profile: TaxProfile): {
  documentType: InvoiceDocumentType;
  mandatoryHeaderNote?: string;
  taxSuppressed: boolean;
} {
  if (profile.countryCode === "IN") {
    if (profile.indiaGstMode === "COMPOSITION") {
      return {
        documentType: "BILL_OF_SUPPLY",
        mandatoryHeaderNote: COMPOSITION_DECLARATION,
        taxSuppressed: true,
      };
    }
    if (profile.indiaGstMode === "UNREGISTERED") {
      return {
        documentType: "RECEIPT",
        taxSuppressed: true,
      };
    }
    return {
      documentType: "TAX_INVOICE",
      taxSuppressed: false,
    };
  }
  return {
    documentType: "TAX_INVOICE",
    taxSuppressed: false,
  };
}

function computeTaxesForAmount(
  netAmount: number,
  group: TaxGroup | undefined,
  decimals: number,
  taxSuppressed: boolean,
): { taxableValue: number; taxAmount: number; taxes: TaxComponentAmount[] } {
  if (!group || taxSuppressed || group.components.length === 0 || netAmount <= 0) {
    return { taxableValue: roundTo(netAmount, decimals), taxAmount: 0, taxes: [] };
  }

  const totalSimpleRate = group.components
    .filter((c) => !c.compoundOnPrevious)
    .reduce((sum, c) => sum + c.ratePercent, 0);

  let taxableValue = netAmount;
  if (group.pricingMode === "INCLUSIVE") {
    // Back-calculate base taxable value from tax-inclusive price
    taxableValue = netAmount / (1 + totalSimpleRate / 100);
  }

  const taxes: TaxComponentAmount[] = [];
  let runningTax = 0;

  for (const comp of group.components) {
    const base = comp.compoundOnPrevious ? taxableValue + runningTax : taxableValue;
    const compAmount = roundTo((base * comp.ratePercent) / 100, decimals);
    runningTax = roundTo(runningTax + compAmount, decimals);
    taxes.push({
      code: comp.code,
      name: comp.name,
      ratePercent: comp.ratePercent,
      amount: compAmount,
    });
  }

  const roundedTaxable =
    group.pricingMode === "INCLUSIVE"
      ? roundTo(netAmount - runningTax, decimals)
      : roundTo(taxableValue, decimals);

  return {
    taxableValue: roundedTaxable,
    taxAmount: runningTax,
    taxes,
  };
}

/**
 * Taxes charged on top of the menu price. Tax already contained in inclusive prices is left out,
 * so these are the only tax rows a customer-facing bill should show.
 */
export function getAddedTaxes(calc: BillCalculationResult): TaxComponentAmount[] {
  const map = new Map<string, TaxComponentAmount>();
  for (const line of calc.lines) {
    const net = line.grossAmount - line.discountAmount;
    if (line.lineTotal - net <= 0.005) continue;
    for (const t of line.taxes) {
      const key = `${t.code}:${t.ratePercent}`;
      const existing = map.get(key);
      if (existing) existing.amount = roundTo(existing.amount + t.amount, 2);
      else map.set(key, { ...t });
    }
  }
  return Array.from(map.values());
}

export function calculateBill(
  input: BillCalculationInput,
  profile: TaxProfile,
): BillCalculationResult {
  const decimals = profile.currency.decimals;
  const docMeta = resolveDocumentMeta(profile);

  // First pass: gross & line-level discounts
  const preBillLines = input.lines.map((line) => {
    const gross = roundTo(line.quantity * line.unitPrice, decimals);
    const lineDisc = Math.min(roundTo(line.discountAmount ?? 0, decimals), gross);
    return {
      line,
      gross,
      lineDisc,
      afterLineDisc: roundTo(gross - lineDisc, decimals),
    };
  });

  const subtotalAfterLineDisc = preBillLines.reduce((s, l) => s + l.afterLineDisc, 0);
  const billDiscTotal = Math.min(
    roundTo(input.billDiscountAmount ?? 0, decimals),
    subtotalAfterLineDisc,
  );

  // Allocate bill-level discount proportionally across lines so GST/VAT is computed on discounted value
  const calculatedLines: CalculatedBillLine[] = [];
  const taxMap = new Map<string, TaxComponentAmount>();
  let remainingBillDisc = billDiscTotal;

  preBillLines.forEach((entry, idx) => {
    const isLast = idx === preBillLines.length - 1;
    let allocatedBillDisc = 0;
    if (billDiscTotal > 0 && subtotalAfterLineDisc > 0) {
      allocatedBillDisc = isLast
        ? roundTo(remainingBillDisc, decimals)
        : roundTo((entry.afterLineDisc / subtotalAfterLineDisc) * billDiscTotal, decimals);
      remainingBillDisc = roundTo(remainingBillDisc - allocatedBillDisc, decimals);
    }

    const totalLineDiscount = roundTo(entry.lineDisc + allocatedBillDisc, decimals);
    const netAmount = roundTo(entry.gross - totalLineDiscount, decimals);
    const group = entry.line.taxGroupId ? profile.taxGroups[entry.line.taxGroupId] : undefined;
    const lineTaxSuppressed = docMeta.taxSuppressed || Boolean(entry.line.isMrp);
    const taxRes = computeTaxesForAmount(netAmount, group, decimals, lineTaxSuppressed);

    for (const t of taxRes.taxes) {
      const key = `${t.code}:${t.ratePercent}`;
      const existing = taxMap.get(key);
      if (existing) {
        existing.amount = roundTo(existing.amount + t.amount, decimals);
      } else {
        taxMap.set(key, { ...t });
      }
    }

    calculatedLines.push({
      lineId: entry.line.lineId,
      itemName: entry.line.itemName,
      quantity: entry.line.quantity,
      unitPrice: entry.line.unitPrice,
      grossAmount: entry.gross,
      discountAmount: totalLineDiscount,
      taxableValue: taxRes.taxableValue,
      taxAmount: taxRes.taxAmount,
      lineTotal: roundTo(taxRes.taxableValue + taxRes.taxAmount, decimals),
      hsnOrSac: entry.line.hsnOrSac ?? group?.hsnOrSac,
      isMrp: entry.line.isMrp,
      kitchenStation: entry.line.kitchenStation,
      taxes: taxRes.taxes,
    });
  });

  const subtotal = roundTo(
    calculatedLines.reduce((s, l) => s + l.grossAmount, 0),
    decimals,
  );
  const totalDiscount = roundTo(
    calculatedLines.reduce((s, l) => s + l.discountAmount, 0),
    decimals,
  );
  const linesTaxable = roundTo(
    calculatedLines.reduce((s, l) => s + l.taxableValue, 0),
    decimals,
  );

  // Optional service charge
  const serviceCharge =
    input.serviceChargePercent && input.serviceChargePercent > 0
      ? roundTo((linesTaxable * input.serviceChargePercent) / 100, decimals)
      : 0;

  let serviceChargeTax = 0;
  if (serviceCharge > 0 && input.serviceChargeTaxGroupId) {
    const scGroup = profile.taxGroups[input.serviceChargeTaxGroupId];
    const scTaxRes = computeTaxesForAmount(serviceCharge, scGroup, decimals, docMeta.taxSuppressed);
    serviceChargeTax = scTaxRes.taxAmount;
    for (const t of scTaxRes.taxes) {
      const key = `${t.code}:${t.ratePercent}`;
      const existing = taxMap.get(key);
      if (existing) {
        existing.amount = roundTo(existing.amount + t.amount, decimals);
      } else {
        taxMap.set(key, { ...t });
      }
    }
  }

  const taxBreakdown = Array.from(taxMap.values());
  const totalTax = roundTo(
    calculatedLines.reduce((s, l) => s + l.taxAmount, 0) + serviceChargeTax,
    decimals,
  );
  const taxableValue = roundTo(linesTaxable + serviceCharge, decimals);
  const unroundedTotal = roundTo(taxableValue + totalTax, decimals);
  const { grandTotal, roundOff } = applyBillRounding(
    unroundedTotal,
    profile.currency.roundingMode,
    decimals,
  );

  return {
    documentType: docMeta.documentType,
    mandatoryHeaderNote: docMeta.mandatoryHeaderNote,
    currencyCode: profile.currency.code,
    subtotal,
    totalDiscount,
    taxableValue,
    serviceCharge,
    totalTax,
    taxBreakdown,
    unroundedTotal,
    roundOff,
    grandTotal,
    lines: calculatedLines,
  };
}
