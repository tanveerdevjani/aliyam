import fs from "node:fs";
import path from "node:path";

export interface PlatformAdminRecord {
  fullName: string;
  username: string;
  passwordHash: string;
}

interface PersistedPlatformFile {
  platformAdmin: PlatformAdminRecord | null;
  restaurants: Record<string, { workspace: unknown; updatedAt: string }>;
}

/**
 * Zero-dependency persistent platform store (atomic JSON file on disk).
 * Works identically on Node 20 LTS and Node 22+ on Oracle VM without native addons.
 */
export class PlatformSqliteDb {
  private readonly filePath: string | null;
  private state: PersistedPlatformFile = {
    platformAdmin: null,
    restaurants: {},
  };

  constructor(dbPath?: string) {
    if (process.env.VITEST && !dbPath) {
      this.filePath = null;
      return;
    }

    const resolved =
      dbPath ??
      path.join(process.env.YAM_DATA_DIR ?? path.resolve(process.cwd(), "data"), "platform.json");

    this.filePath = resolved;
    fs.mkdirSync(path.dirname(resolved), { recursive: true });
    if (fs.existsSync(resolved)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(resolved, "utf8")) as PersistedPlatformFile;
        this.state = {
          platformAdmin: parsed.platformAdmin ?? null,
          restaurants: parsed.restaurants ?? {},
        };
      } catch (err) {
        // Keep the unreadable file for recovery instead of overwriting it on the next save
        const backup = `${resolved}.corrupt-${Date.now()}`;
        fs.renameSync(resolved, backup);
        console.error(`Platform data file could not be read; moved to ${backup}`, err);
      }
    }
  }

  private persist(): void {
    if (!this.filePath) return;
    const tmp = `${this.filePath}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(this.state, null, 2), "utf8");
    fs.renameSync(tmp, this.filePath);
  }

  getPlatformAdmin(): PlatformAdminRecord | null {
    return this.state.platformAdmin;
  }

  setPlatformAdmin(admin: PlatformAdminRecord | null): void {
    this.state.platformAdmin = admin;
    this.persist();
  }

  getAllRestaurants(): Record<string, unknown> {
    const result: Record<string, unknown> = {};
    for (const [slug, rec] of Object.entries(this.state.restaurants)) {
      result[slug] = rec.workspace;
    }
    return result;
  }

  getRestaurant(slug: string): { workspace: unknown; updatedAt: string } | null {
    return this.state.restaurants[slug] ?? null;
  }

  upsertRestaurant(slug: string, workspace: unknown): string {
    const now = new Date().toISOString();
    this.state.restaurants[slug] = { workspace, updatedAt: now };
    this.persist();
    return now;
  }

  deleteRestaurant(slug: string): void {
    delete this.state.restaurants[slug];
    this.persist();
  }

  clearAll(): void {
    this.state = { platformAdmin: null, restaurants: {} };
    this.persist();
  }
}
