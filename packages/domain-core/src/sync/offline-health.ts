export interface OfflineQueueHealth {
  unsyncedCount: number;
  oldestUnsyncedAt?: string;
  oldestAgeHours: number;
  status: "OK" | "WARN_24H" | "CRITICAL_5D";
}

/**
 * Evaluates offline outbox queue age so counters see a clear warning
 * before reaching the 5-day offline sync safety threshold.
 */
export function evaluateOfflineQueueHealth(
  unsyncedTimestampsIso: string[],
  now: Date = new Date(),
): OfflineQueueHealth {
  if (unsyncedTimestampsIso.length === 0) {
    return { unsyncedCount: 0, oldestAgeHours: 0, status: "OK" };
  }

  let oldestMs = Infinity;
  let oldestIso = unsyncedTimestampsIso[0];
  for (const ts of unsyncedTimestampsIso) {
    const ms = Date.parse(ts);
    if (!Number.isNaN(ms) && ms < oldestMs) {
      oldestMs = ms;
      oldestIso = ts;
    }
  }

  const ageHours = Math.max(0, Math.round(((now.getTime() - oldestMs) / 3_600_000) * 10) / 10);
  const status =
    ageHours >= 120 ? "CRITICAL_5D" : ageHours >= 24 ? "WARN_24H" : "OK";

  return {
    unsyncedCount: unsyncedTimestampsIso.length,
    oldestUnsyncedAt: oldestIso,
    oldestAgeHours: ageHours,
    status,
  };
}
