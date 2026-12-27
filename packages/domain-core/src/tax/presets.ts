import type { TaxProfile } from "./types.js";

export function createIndiaGstRegularPreset(options?: {
  gstin?: string;
  fssai?: string;
  pricingMode?: "EXCLUSIVE" | "INCLUSIVE";
}): TaxProfile {
  const pricingMode = options?.pricingMode ?? "EXCLUSIVE";
  return {
    countryCode: "IN",
    indiaGstMode: "REGULAR",
    taxRegistrationNumber: options?.gstin,
    fssaiNumber: options?.fssai,
    currency: {
      code: "INR",
      symbol: "₹",
      decimals: 2,
      grouping: "INDIAN",
      roundingMode: "NEAREST_1",
    },
    taxGroups: {
      GST_5: {
        id: "GST_5",
        name: "GST 5% (Restaurant)",
        pricingMode,
        hsnOrSac: "996331",
        components: [
          { code: "CGST", name: "CGST", ratePercent: 2.5 },
          { code: "SGST", name: "SGST", ratePercent: 2.5 },
        ],
      },
      GST_5_INCL: {
        id: "GST_5_INCL",
        name: "GST included in price",
        pricingMode: "INCLUSIVE",
        hsnOrSac: "996331",
        components: [
          { code: "CGST", name: "CGST", ratePercent: 2.5 },
          { code: "SGST", name: "SGST", ratePercent: 2.5 },
        ],
      },
      GST_18: {
        id: "GST_18",
        name: "GST 18%",
        pricingMode,
        hsnOrSac: "996331",
        components: [
          { code: "CGST", name: "CGST", ratePercent: 9 },
          { code: "SGST", name: "SGST", ratePercent: 9 },
        ],
      },
      GST_28_CESS_12: {
        id: "GST_28_CESS_12",
        name: "GST 28% + Cess 12% (Aerated Beverages)",
        pricingMode,
        hsnOrSac: "220210",
        components: [
          { code: "CGST", name: "CGST", ratePercent: 14 },
          { code: "SGST", name: "SGST", ratePercent: 14 },
          { code: "CESS", name: "Compensation Cess", ratePercent: 12 },
        ],
      },
      MRP_EXEMPT: {
        id: "MRP_EXEMPT",
        name: "MRP / Exempt (No Additional GST)",
        pricingMode: "INCLUSIVE",
        components: [],
      },
    },
  };
}

export function createIndiaGstCompositionPreset(options?: {
  gstin?: string;
  fssai?: string;
}): TaxProfile {
  return {
    countryCode: "IN",
    indiaGstMode: "COMPOSITION",
    taxRegistrationNumber: options?.gstin,
    fssaiNumber: options?.fssai,
    currency: {
      code: "INR",
      symbol: "₹",
      decimals: 2,
      grouping: "INDIAN",
      roundingMode: "NEAREST_1",
    },
    taxGroups: {
      EXEMPT_COMPOSITION: {
        id: "EXEMPT_COMPOSITION",
        name: "Composition (No GST Charged)",
        pricingMode: "EXCLUSIVE",
        hsnOrSac: "996331",
        components: [],
      },
    },
  };
}

export function createUaeVatPreset(trn?: string): TaxProfile {
  return {
    countryCode: "AE",
    taxRegistrationNumber: trn,
    currency: {
      code: "AED",
      symbol: "AED ",
      decimals: 2,
      grouping: "INTERNATIONAL",
      roundingMode: "EXACT",
    },
    taxGroups: {
      VAT_5: {
        id: "VAT_5",
        name: "UAE VAT 5%",
        pricingMode: "INCLUSIVE",
        components: [{ code: "VAT", name: "VAT", ratePercent: 5 }],
      },
    },
  };
}

export function createUsSalesTaxPreset(stateRate = 6, cityRate = 2.25): TaxProfile {
  return {
    countryCode: "US",
    currency: {
      code: "USD",
      symbol: "$",
      decimals: 2,
      grouping: "INTERNATIONAL",
      roundingMode: "EXACT",
    },
    taxGroups: {
      SALES_TAX: {
        id: "SALES_TAX",
        name: "State + City Sales Tax",
        pricingMode: "EXCLUSIVE",
        components: [
          { code: "STATE_TAX", name: "State Tax", ratePercent: stateRate },
          { code: "CITY_TAX", name: "City Tax", ratePercent: cityRate },
        ],
      },
    },
  };
}
