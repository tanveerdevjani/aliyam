import crypto from "node:crypto";
import type { PlanCode } from "./plans.js";

export interface OfflineLicensePayload {
  licenseId: string;
  customerId: string;
  restaurantSlug: string;
  planCode: PlanCode;
  issuedAt: string;
  expiresAt: string;
}

function toBase64Url(input: string): string {
  return Buffer.from(input, "utf8").toString("base64url");
}

function fromBase64Url(input: string): string {
  return Buffer.from(input, "base64url").toString("utf8");
}

/**
 * Signs an offline license renewal token using HMAC-SHA256.
 * Issued by Super-Admin after approving an offline payment (UPI/NEFT/Cash/Cheque).
 */
export function signOfflineLicenseToken(payload: OfflineLicensePayload, secret: string): string {
  const encoded = toBase64Url(JSON.stringify(payload));
  const sig = crypto.createHmac("sha256", secret).update(encoded).digest("base64url");
  return `${encoded}.${sig}`;
}

/**
 * Verifies a signed offline license token locally without internet access.
 */
export function verifyOfflineLicenseToken(
  token: string,
  secret: string,
  now: Date = new Date(),
): { valid: true; payload: OfflineLicensePayload } | { valid: false; reason: string } {
  const parts = token.split(".");
  if (parts.length !== 2) {
    return { valid: false, reason: "Malformed license token." };
  }
  const [encoded, sig] = parts;
  const expectedSig = crypto.createHmac("sha256", secret).update(encoded).digest("base64url");

  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return { valid: false, reason: "Invalid license signature." };
  }

  let payload: OfflineLicensePayload;
  try {
    payload = JSON.parse(fromBase64Url(encoded)) as OfflineLicensePayload;
  } catch {
    return { valid: false, reason: "Corrupted license payload." };
  }

  if (Date.parse(payload.expiresAt) < now.getTime()) {
    return { valid: false, reason: `License expired on ${payload.expiresAt}.` };
  }

  return { valid: true, payload };
}
