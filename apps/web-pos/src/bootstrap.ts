import { extractTenantSlugFromPath, resolveTenantRoutes } from "@yam/domain-core";
import { buildTenantPwaManifest } from "@yam/ui";

/**
 * Bootstrap helper for the web app (React UI will be wired here in Phase 2).
 * Resolves tenant context from path (/pos/<slug>) so all routes and PWA scopes stay isolated.
 */
export function resolveWebBootstrap(pathname: string) {
  const slug = extractTenantSlugFromPath(pathname);
  if (!slug) {
    return null;
  }
  const routes = resolveTenantRoutes(slug);
  const manifest = buildTenantPwaManifest({ slug, restaurantName: slug });
  return { slug, routes, manifest };
}
