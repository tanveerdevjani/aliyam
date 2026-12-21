import { CustomerSeedPackSchema, type CustomerSeedPack } from "./schema.js";

export type SeedPackLoadResult =
  | { ok: true; pack: CustomerSeedPack }
  | { ok: false; errors: string[] };

/**
 * Validates and parses a JSON string or object representing a Customer Seed Pack (.pospack.json).
 * Also verifies referential integrity (menu item categories & tax groups exist).
 */
export function importSeedPack(raw: string | unknown): SeedPackLoadResult {
  let parsedJson: unknown = raw;
  if (typeof raw === "string") {
    try {
      parsedJson = JSON.parse(raw);
    } catch (err) {
      return {
        ok: false,
        errors: [`Invalid JSON: ${err instanceof Error ? err.message : String(err)}`],
      };
    }
  }

  const result = CustomerSeedPackSchema.safeParse(parsedJson);
  if (!result.success) {
    return {
      ok: false,
      errors: result.error.issues.map((i) => `${i.path.join(".") || "root"}: ${i.message}`),
    };
  }

  const pack = result.data;
  const errors: string[] = [];

  const categoryIds = new Set(pack.categories.map((c) => c.id));
  const taxGroupIds = new Set(Object.keys(pack.taxProfile.taxGroups));

  for (const item of pack.menuItems) {
    if (!categoryIds.has(item.categoryId)) {
      errors.push(`menuItems[${item.sku}]: unknown categoryId "${item.categoryId}"`);
    }
    if (item.taxGroupId && !taxGroupIds.has(item.taxGroupId)) {
      errors.push(`menuItems[${item.sku}]: unknown taxGroupId "${item.taxGroupId}"`);
    }
  }

  const counterCodes = new Set<string>();
  for (const counter of pack.counters) {
    if (counterCodes.has(counter.code)) {
      errors.push(`counters: duplicate counter code "${counter.code}"`);
    }
    counterCodes.add(counter.code);
  }

  if (errors.length > 0) {
    return { ok: false, errors };
  }

  return { ok: true, pack };
}

/**
 * Validates and serializes a Customer Seed Pack to pretty JSON for file export (.pospack.json).
 */
export function exportSeedPack(pack: CustomerSeedPack): string {
  const checked = importSeedPack(pack);
  if (!checked.ok) {
    throw new Error(`Cannot export invalid seed pack:\n${checked.errors.join("\n")}`);
  }
  return JSON.stringify(checked.pack, null, 2);
}
