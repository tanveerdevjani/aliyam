export type NumberGroupingSystem = "INDIAN" | "INTERNATIONAL";

export type BillRoundingMode = "EXACT" | "NEAREST_1" | "NEAREST_0_05";

export type TaxPricingMode = "EXCLUSIVE" | "INCLUSIVE";

export type IndiaGstMode = "REGULAR" | "COMPOSITION" | "UNREGISTERED";

export type InvoiceDocumentType = "TAX_INVOICE" | "BILL_OF_SUPPLY" | "RECEIPT";

export interface CurrencyConfig {
  code: string; // ISO 4217: INR, USD, AED, GBP, EUR, SGD
  symbol: string; // ₹, $, AED, £
  decimals: 0 | 2 | 3;
  grouping: NumberGroupingSystem;
  roundingMode: BillRoundingMode;
}

export interface TaxComponent {
  code: string; // e.g. "CGST", "SGST", "IGST", "CESS", "VAT", "STATE_TAX"
  name: string;
  ratePercent: number; // e.g. 2.5 for 2.5%
  compoundOnPrevious?: boolean;
}

export interface TaxGroup {
  id: string;
  name: string; // e.g. "GST 5%", "GST 18%", "UAE VAT 5%"
  pricingMode: TaxPricingMode;
  hsnOrSac?: string; // e.g. "996331" for restaurant service
  components: TaxComponent[];
}

export interface TaxProfile {
  countryCode: string; // "IN", "AE", "GB", "US"
  currency: CurrencyConfig;
  indiaGstMode?: IndiaGstMode;
  taxRegistrationNumber?: string; // GSTIN / TRN / VAT ID
  fssaiNumber?: string;
  taxGroups: Record<string, TaxGroup>;
}

export interface BillLineInput {
  lineId: string;
  itemName: string;
  quantity: number;
  unitPrice: number;
  taxGroupId?: string;
  discountAmount?: number; // flat line discount before tax
  hsnOrSac?: string;
  /** MRP items (e.g. packaged water bottle) carry no additional GST */
  isMrp?: boolean;
  /** Preparation station / food counter (e.g. MAIN, SHAWARMA, TANDOOR) */
  kitchenStation?: string;
}

export interface TaxComponentAmount {
  code: string;
  name: string;
  ratePercent: number;
  amount: number;
}

export interface CalculatedBillLine {
  lineId: string;
  itemName: string;
  quantity: number;
  unitPrice: number;
  grossAmount: number;
  discountAmount: number;
  taxableValue: number;
  taxAmount: number;
  lineTotal: number;
  hsnOrSac?: string;
  isMrp?: boolean;
  kitchenStation?: string;
  taxes: TaxComponentAmount[];
}

export interface BillCalculationInput {
  lines: BillLineInput[];
  billDiscountAmount?: number; // flat bill-level discount allocated proportionally
  serviceChargePercent?: number;
  serviceChargeTaxGroupId?: string;
}

export interface BillCalculationResult {
  documentType: InvoiceDocumentType;
  mandatoryHeaderNote?: string;
  currencyCode: string;
  subtotal: number;
  totalDiscount: number;
  taxableValue: number;
  serviceCharge: number;
  totalTax: number;
  taxBreakdown: TaxComponentAmount[];
  unroundedTotal: number;
  roundOff: number;
  grandTotal: number;
  lines: CalculatedBillLine[];
}

export const COMPOSITION_DECLARATION =
  "composition taxable person, not eligible to collect tax on supplies";
