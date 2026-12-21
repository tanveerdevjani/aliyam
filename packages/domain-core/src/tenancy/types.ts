import { DEFAULT_BRAND_CONFIG, RESERVED_TENANT_SLUGS, type BrandConfig } from "../brand.js";

export type DeploymentMode = "CLOUD_WEBAPP" | "LOCAL_PC_STANDALONE" | "LOCAL_PC_HYBRID";

export type TenantStatus = "ACTIVE" | "SUSPENDED" | "TRIAL" | "CANCELLED";

export interface CustomerAccount {
  id: string;
  legalName: string;
  ownerEmail: string;
  ownerPhone: string;
  planCode: string;
  status: TenantStatus;
  createdAt: string;
}

/**
 * Independent operational unit.
 * Menu, prices, taxes, staff, tables, and reports belong to a Restaurant.
 */
export interface Restaurant {
  id: string;
  customerId: string;
  slug: string;
  name: string;
  city: string;
  countryCode: string;
  deploymentMode: DeploymentMode;
  customDomain?: string;
  billRetentionYears?: number;
  createdAt: string;
}

/**
 * Billing terminal inside a Restaurant.
 * Counters in the same restaurant share menu, prices, and staff,
 * while each counter has its own bill-number series and hardware config.
 */
export interface Counter {
  id: string;
  customerId: string;
  restaurantId: string;
  code: string; // e.g. "C1", "C2"
  name: string; // e.g. "Main Counter"
  isLanHub: boolean;
  billSeriesPrefix: string; // e.g. "PUN-C1"
  active: boolean;
}

export interface TenantRouteInfo {
  slug: string;
  basePath: string;
  cookiePath: string;
  pwaScope: string;
  publicUrl: string;
  customDomainUrl?: string;
  routes: {
    dashboard: string;
    billing: string;
    kds: string;
  };
}

const SLUG_REGEX = /^[a-z0-9](?:[a-z0-9-]{1,48}[a-z0-9])?$/;

export function validateTenantSlug(slug: string): { valid: true } | { valid: false; reason: string } {
  if (!slug || slug.trim() !== slug) {
    return { valid: false, reason: "Slug cannot be empty or have surrounding whitespace." };
  }
  if (!SLUG_REGEX.test(slug)) {
    return {
      valid: false,
      reason: "Slug must be 3–50 chars, lowercase alphanumeric with optional internal hyphens.",
    };
  }
  if (RESERVED_TENANT_SLUGS.has(slug)) {
    return { valid: false, reason: `Slug "${slug}" is reserved by the platform.` };
  }
  return { valid: true };
}

/**
 * Resolves path-based URL, cookie path, and PWA scope for a restaurant slug.
 * Example: www.yamsolutions.com/pos/ajwaarestaurant
 */
export function resolveTenantRoutes(
  slug: string,
  options?: { customDomain?: string; brand?: BrandConfig; protocol?: "https" | "http" },
): TenantRouteInfo {
  const check = validateTenantSlug(slug);
  if (!check.valid) {
    throw new Error(`Invalid tenant slug "${slug}": ${check.reason}`);
  }
  const brand = options?.brand ?? DEFAULT_BRAND_CONFIG;
  const protocol = options?.protocol ?? "https";
  const normalizedBase = brand.tenantBasePath.replace(/\/+$/, "");
  const basePath = `${normalizedBase}/${slug}`;

  return {
    slug,
    basePath,
    cookiePath: `${basePath}/`,
    pwaScope: `${basePath}/`,
    publicUrl: `${protocol}://${brand.primaryDomain}${basePath}`,
    customDomainUrl: options?.customDomain ? `${protocol}://${options.customDomain}` : undefined,
    routes: {
      dashboard: `${basePath}/dashboard`,
      billing: `${basePath}/billing`,
      kds: `${basePath}/kds`,
    },
  };
}

/**
 * Extracts tenant slug from an incoming URL pathname (e.g. "/pos/ajwaarestaurant/billing").
 */
export function extractTenantSlugFromPath(
  pathname: string,
  brand: BrandConfig = DEFAULT_BRAND_CONFIG,
): string | null {
  const prefix = `${brand.tenantBasePath.replace(/\/+$/, "")}/`;
  if (!pathname.startsWith(prefix)) {
    return null;
  }
  const remainder = pathname.slice(prefix.length);
  const [segment] = remainder.split("/");
  if (!segment) {
    return null;
  }
  const check = validateTenantSlug(segment);
  return check.valid ? segment : null;
}
