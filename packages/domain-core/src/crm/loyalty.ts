export interface LoyaltyRule {
  earnPointsPerCurrencyUnit: number; // e.g. 0.01 => 1 point per ₹100
  currencyValuePerPoint: number; // e.g. 1 => 1 point = ₹1 discount
  minRedeemPoints: number;
}

export function calculateEarnedLoyaltyPoints(grandTotal: number, rule: LoyaltyRule): number {
  if (grandTotal <= 0) return 0;
  return Math.floor(grandTotal * rule.earnPointsPerCurrencyUnit);
}

export function calculateLoyaltyRedemptionDiscount(
  availablePoints: number,
  requestedPoints: number,
  rule: LoyaltyRule,
): { pointsUsed: number; discountAmount: number } {
  const usable = Math.min(availablePoints, requestedPoints);
  if (usable < rule.minRedeemPoints) {
    return { pointsUsed: 0, discountAmount: 0 };
  }
  return {
    pointsUsed: usable,
    discountAmount: Math.round(usable * rule.currencyValuePerPoint * 100) / 100,
  };
}

/**
 * Builds a zero-cost WhatsApp digital bill & feedback link (wa.me).
 */
export function buildWhatsAppDigitalBillUrl(params: {
  phoneWithCountryCode: string; // e.g. "919822000001"
  restaurantName: string;
  billNumber: string;
  formattedTotal: string;
  feedbackUrl?: string;
}): string {
  const digits = params.phoneWithCountryCode.replace(/\D/g, "");
  const lines = [
    `Thank you for dining at ${params.restaurantName}!`,
    `Bill No: ${params.billNumber}`,
    `Total Paid: ${params.formattedTotal}`,
  ];
  if (params.feedbackUrl) {
    lines.push(`Share feedback: ${params.feedbackUrl}`);
  }
  return `https://wa.me/${digits}?text=${encodeURIComponent(lines.join("\n"))}`;
}
