/**
 * Centralized platform brand configuration.
 * Kept in one place so a future brand or domain rename requires no scattered edits.
 */
export interface BrandConfig {
  readonly brandKey: string;
  readonly displayName: string;
  readonly primaryDomain: string;
  readonly tenantBasePath: string;
  readonly superAdminPath: string;
  readonly defaultBillRetentionYears: number;
}

export const DEFAULT_BRAND_CONFIG: BrandConfig = {
  brandKey: "yamsolutions",
  displayName: "ALIYAM POS",
  primaryDomain: "www.yamsolutions.com",
  tenantBasePath: "/pos",
  superAdminPath: "/super-admin",
  defaultBillRetentionYears: 6,
};

export const RESERVED_TENANT_SLUGS: ReadonlySet<string> = new Set([
  "admin",
  "super-admin",
  "superadmin",
  "api",
  "auth",
  "login",
  "logout",
  "pos",
  "dashboard",
  "kds",
  "health",
  "status",
  "static",
  "assets",
  "webhooks",
  "billing",
  "support",
  "docs",
]);
