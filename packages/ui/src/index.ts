import { resolveTenantRoutes, type TenantRouteInfo } from "@yam/domain-core";

/**
 * Generates a tenant-scoped PWA Web App Manifest object so each restaurant
 * installed from /pos/<slug> has an isolated scope and start_url.
 */
export function buildTenantPwaManifest(params: {
  slug: string;
  restaurantName: string;
  themeColor?: string;
}): Record<string, unknown> {
  const routes: TenantRouteInfo = resolveTenantRoutes(params.slug);
  return {
    name: `${params.restaurantName} POS`,
    short_name: params.restaurantName.slice(0, 12),
    start_url: routes.routes.billing,
    scope: routes.pwaScope,
    display: "standalone",
    background_color: "#ffffff",
    theme_color: params.themeColor ?? "#0f172a",
  };
}
