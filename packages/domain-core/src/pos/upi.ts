/**
 * Builds a standard NPCI UPI deep-link URI for zero-gateway dynamic QR generation.
 * Cashiers display this as a QR code on screen or print it on the 80mm/58mm bill.
 */
export function buildUpiPaymentUri(params: {
  vpa: string; // e.g. "ajwaarestaurant@upi"
  payeeName: string;
  amount: number;
  billNumber: string;
  note?: string;
}): string {
  const query = new URLSearchParams({
    pa: params.vpa.trim(),
    pn: params.payeeName.trim(),
    am: params.amount.toFixed(2),
    cu: "INR",
    tr: params.billNumber,
    tn: params.note ?? `Bill ${params.billNumber}`,
  });
  return `upi://pay?${query.toString()}`;
}
