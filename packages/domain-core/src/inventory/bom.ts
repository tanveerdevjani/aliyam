export type BaseUnit = "g" | "ml" | "pcs";
export type InputUnit = BaseUnit | "kg" | "L";

export interface RawMaterial {
  id: string;
  name: string;
  baseUnit: BaseUnit;
  currentStock: number; // stored in baseUnit
  reorderLevel: number; // stored in baseUnit
  costPerBaseUnit: number;
}

export interface RecipeIngredient {
  materialId: string;
  quantity: number;
  unit: InputUnit;
}

export interface RecipeBom {
  sku: string;
  ingredients: RecipeIngredient[];
}

export interface LowStockAlert {
  materialId: string;
  materialName: string;
  currentStock: number;
  reorderLevel: number;
  baseUnit: BaseUnit;
}

export function convertToBaseUnit(quantity: number, unit: InputUnit): {
  quantity: number;
  baseUnit: BaseUnit;
} {
  if (unit === "kg") return { quantity: quantity * 1000, baseUnit: "g" };
  if (unit === "L") return { quantity: quantity * 1000, baseUnit: "ml" };
  return { quantity, baseUnit: unit };
}

/**
 * Calculates recipe food cost (COGS) for 1 unit of a dish.
 */
export function calculateRecipeCost(
  recipe: RecipeBom,
  materials: Record<string, RawMaterial>,
): number {
  let total = 0;
  for (const ing of recipe.ingredients) {
    const mat = materials[ing.materialId];
    if (!mat) continue;
    const { quantity } = convertToBaseUnit(ing.quantity, ing.unit);
    total += quantity * mat.costPerBaseUnit;
  }
  return Math.round((total + Number.EPSILON) * 100) / 100;
}

/**
 * Auto-deducts raw materials for sold menu items and returns updated stock + low-stock alerts.
 */
export function deductInventoryForSale(params: {
  soldItems: Array<{ sku: string; quantity: number }>;
  recipes: Record<string, RecipeBom>;
  materials: Record<string, RawMaterial>;
}): {
  updatedMaterials: Record<string, RawMaterial>;
  lowStockAlerts: LowStockAlert[];
} {
  const updated: Record<string, RawMaterial> = {};
  for (const [id, m] of Object.entries(params.materials)) {
    updated[id] = { ...m };
  }

  for (const sold of params.soldItems) {
    const recipe = params.recipes[sold.sku];
    if (!recipe) continue;
    for (const ing of recipe.ingredients) {
      const mat = updated[ing.materialId];
      if (!mat) continue;
      const { quantity } = convertToBaseUnit(ing.quantity * sold.quantity, ing.unit);
      mat.currentStock = Math.max(0, Math.round((mat.currentStock - quantity) * 100) / 100);
    }
  }

  const lowStockAlerts: LowStockAlert[] = Object.values(updated)
    .filter((m) => m.currentStock <= m.reorderLevel)
    .map((m) => ({
      materialId: m.id,
      materialName: m.name,
      currentStock: m.currentStock,
      reorderLevel: m.reorderLevel,
      baseUnit: m.baseUnit,
    }));

  return { updatedMaterials: updated, lowStockAlerts };
}
