import type { FinalizedBill } from "../pos/types.js";
import type { LowStockAlert } from "../inventory/bom.js";

/**
 * Extension hook interface for Tier-2 bespoke enterprise customer customizations.
 * Keeps `release/master` clean while allowing isolated customer plugin modules.
 */
export interface PosPlugin {
  readonly id: string;
  readonly version: string;
  afterBillFinalize?: (bill: FinalizedBill) => void | Promise<void>;
  onStockLow?: (alerts: LowStockAlert[]) => void | Promise<void>;
}

export class PluginRegistry {
  private plugins: PosPlugin[] = [];

  register(plugin: PosPlugin): void {
    if (this.plugins.some((p) => p.id === plugin.id)) {
      throw new Error(`Plugin "${plugin.id}" is already registered.`);
    }
    this.plugins.push(plugin);
  }

  list(): readonly PosPlugin[] {
    return this.plugins;
  }

  async emitAfterBillFinalize(bill: FinalizedBill): Promise<void> {
    for (const plugin of this.plugins) {
      if (plugin.afterBillFinalize) {
        await plugin.afterBillFinalize(bill);
      }
    }
  }

  async emitStockLow(alerts: LowStockAlert[]): Promise<void> {
    if (alerts.length === 0) return;
    for (const plugin of this.plugins) {
      if (plugin.onStockLow) {
        await plugin.onStockLow(alerts);
      }
    }
  }
}
