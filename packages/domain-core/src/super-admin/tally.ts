import type { FinalizedBill } from "../pos/types.js";

function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function toTallyDate(iso: string): string {
  return iso.slice(0, 10).replace(/-/g, "");
}

/**
 * Exports finalized (non-voided) bills into TallyPrime-compatible Sales Voucher XML.
 */
export function exportBillsToTallyXml(bills: FinalizedBill[], companyName: string): string {
  const activeBills = bills.filter((b) => b.status === "FINALIZED");
  const vouchers = activeBills
    .map((b) => {
      const date = toTallyDate(b.issuedAt);
      const taxEntries = b.calculation.taxBreakdown
        .map(
          (t) => `        <ALLLEDGERENTRIES.LIST>
          <LEDGERNAME>${escapeXml(t.name)} ${t.ratePercent}%</LEDGERNAME>
          <ISDEEMEDPOSITIVE>No</ISDEEMEDPOSITIVE>
          <AMOUNT>${t.amount.toFixed(2)}</AMOUNT>
        </ALLLEDGERENTRIES.LIST>`,
        )
        .join("\n");

      return `      <TALLYMESSAGE>
        <VOUCHER VCHTYPE="Sales" ACTION="Create">
          <DATE>${date}</DATE>
          <VOUCHERNUMBER>${escapeXml(b.billNumber)}</VOUCHERNUMBER>
          <PARTYLEDGERNAME>Cash / POS Sales</PARTYLEDGERNAME>
          <ALLLEDGERENTRIES.LIST>
            <LEDGERNAME>Cash / POS Sales</LEDGERNAME>
            <ISDEEMEDPOSITIVE>Yes</ISDEEMEDPOSITIVE>
            <AMOUNT>-${b.calculation.grandTotal.toFixed(2)}</AMOUNT>
          </ALLLEDGERENTRIES.LIST>
          <ALLLEDGERENTRIES.LIST>
            <LEDGERNAME>Restaurant Sales</LEDGERNAME>
            <ISDEEMEDPOSITIVE>No</ISDEEMEDPOSITIVE>
            <AMOUNT>${b.calculation.taxableValue.toFixed(2)}</AMOUNT>
          </ALLLEDGERENTRIES.LIST>
${taxEntries}
        </VOUCHER>
      </TALLYMESSAGE>`;
    })
    .join("\n");

  return `<?xml version="1.0" encoding="UTF-8"?>
<ENVELOPE>
  <HEADER><TALLYREQUEST>Import Data</TALLYREQUEST></HEADER>
  <BODY>
    <IMPORTDATA>
      <REQUESTDESC>
        <REPORTNAME>Vouchers</REPORTNAME>
        <STATICVARIABLES><SVCURRENTCOMPANY>${escapeXml(companyName)}</SVCURRENTCOMPANY></STATICVARIABLES>
      </REQUESTDESC>
      <REQUESTDATA>
${vouchers}
      </REQUESTDATA>
    </IMPORTDATA>
  </BODY>
</ENVELOPE>`;
}
