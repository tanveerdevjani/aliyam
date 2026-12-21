import type { PlatformAdminAccount, PlatformState, RestaurantWorkspace } from "./types";

export type CloudSyncStatus = "OFFLINE_DESKTOP" | "SYNCING" | "SYNCED" | "OFFLINE_PENDING";

export async function fetchPlatformFromCloud(): Promise<PlatformState | null> {
  try {
    const res = await fetch("/api/platform", { cache: "no-store" });
    if (!res.ok) return null;
    const data = (await res.json()) as {
      platformAdmin?: PlatformAdminAccount | null;
      restaurants?: Record<string, RestaurantWorkspace>;
    };
    return {
      platformAdmin: data.platformAdmin ?? null,
      restaurants: data.restaurants ?? {},
    };
  } catch {
    return null;
  }
}

export async function fetchWorkspaceFromCloud(
  slug: string,
): Promise<{ workspace: RestaurantWorkspace | null; platformAdmin: PlatformAdminAccount | null } | null> {
  try {
    const res = await fetch(`/pos/${encodeURIComponent(slug)}/api/workspace`, { cache: "no-store" });
    if (res.status === 404) {
      const data = (await res.json()) as { platformAdmin?: PlatformAdminAccount | null };
      return { workspace: null, platformAdmin: data.platformAdmin ?? null };
    }
    if (!res.ok) return null;
    const data = (await res.json()) as {
      workspace?: RestaurantWorkspace;
      platformAdmin?: PlatformAdminAccount | null;
    };
    return {
      workspace: data.workspace ?? null,
      platformAdmin: data.platformAdmin ?? null,
    };
  } catch {
    return null;
  }
}

export async function pushPlatformAdminToCloud(admin: PlatformAdminAccount | null): Promise<boolean> {
  try {
    const res = await fetch("/api/platform/admin", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ platformAdmin: admin }),
    });
    return res.ok;
  } catch {
    return false;
  }
}

export async function pushWorkspaceToCloud(slug: string, workspace: RestaurantWorkspace): Promise<boolean> {
  try {
    const res = await fetch(`/pos/${encodeURIComponent(slug)}/api/workspace`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ workspace }),
    });
    return res.ok;
  } catch {
    return false;
  }
}

export async function deleteWorkspaceFromCloud(slug: string): Promise<boolean> {
  try {
    const res = await fetch(`/pos/${encodeURIComponent(slug)}/api/workspace`, {
      method: "DELETE",
    });
    return res.ok;
  } catch {
    return false;
  }
}
