import { z } from "zod";
import { validateTenantSlug } from "../tenancy/types.js";

export const SEED_PACK_SCHEMA_VERSION = "1.0.0" as const;

const TaxComponentSchema = z.object({
  code: z.string().min(1),
  name: z.string().min(1),
  ratePercent: z.number().min(0).max(100),
  compoundOnPrevious: z.boolean().optional(),
});

const TaxGroupSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  pricingMode: z.enum(["EXCLUSIVE", "INCLUSIVE"]),
  hsnOrSac: z.string().optional(),
  components: z.array(TaxComponentSchema),
});

const CurrencyConfigSchema = z.object({
  code: z.string().length(3),
  symbol: z.string().min(1),
  decimals: z.union([z.literal(0), z.literal(2), z.literal(3)]),
  grouping: z.enum(["INDIAN", "INTERNATIONAL"]),
  roundingMode: z.enum(["EXACT", "NEAREST_1", "NEAREST_0_05"]),
});

const TaxProfileSchema = z.object({
  countryCode: z.string().length(2),
  currency: CurrencyConfigSchema,
  indiaGstMode: z.enum(["REGULAR", "COMPOSITION", "UNREGISTERED"]).optional(),
  taxRegistrationNumber: z.string().optional(),
  fssaiNumber: z.string().optional(),
  taxGroups: z.record(z.string(), TaxGroupSchema),
});

const CounterSeedSchema = z.object({
  code: z.string().min(1).max(4),
  name: z.string().min(1),
  isLanHub: z.boolean().default(false),
  billSeriesPrefix: z.string().min(1).max(4),
});

const AreaSeedSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  priceListCode: z.string().default("DEFAULT"),
  tables: z.array(
    z.object({
      code: z.string().min(1),
      capacity: z.number().int().positive(),
    }),
  ),
});

const MenuItemSeedSchema = z.object({
  sku: z.string().min(1),
  shortCode: z.string().optional(),
  name: z.string().min(1),
  categoryId: z.string().min(1),
  dietaryTag: z.enum(["VEG", "NON_VEG", "EGG", "VEGAN", "JAIN"]).default("VEG"),
  kitchenStation: z.string().default("MAIN"),
  taxGroupId: z.string().optional(),
  hsnOrSac: z.string().optional(),
  prices: z.record(z.string(), z.number().nonnegative()), // e.g. { DEFAULT: 180, AC: 200, SWIGGY: 220 }
  variants: z
    .array(
      z.object({
        name: z.string().min(1),
        priceDelta: z.number(),
      }),
    )
    .optional(),
});

export const CustomerSeedPackSchema = z.object({
  schemaVersion: z.literal(SEED_PACK_SCHEMA_VERSION),
  exportedAt: z.string().datetime(),
  restaurant: z.object({
    slug: z.string().refine((s) => validateTenantSlug(s).valid, {
      message: "Invalid or reserved restaurant slug",
    }),
    name: z.string().min(1),
    city: z.string().min(1),
    countryCode: z.string().length(2),
    deploymentMode: z.enum(["CLOUD_WEBAPP", "LOCAL_PC_STANDALONE", "LOCAL_PC_HYBRID"]),
    customDomain: z.string().optional(),
    billRetentionYears: z.number().int().min(1).max(20).optional(),
    receiptHeader: z.array(z.string()).default([]),
    receiptFooter: z.array(z.string()).default([]),
  }),
  taxProfile: TaxProfileSchema,
  counters: z.array(CounterSeedSchema).min(1),
  areas: z.array(AreaSeedSchema).default([]),
  categories: z.array(
    z.object({
      id: z.string().min(1),
      name: z.string().min(1),
      sortOrder: z.number().int().default(0),
    }),
  ),
  menuItems: z.array(MenuItemSeedSchema),
});

export type CustomerSeedPack = z.infer<typeof CustomerSeedPackSchema>;
