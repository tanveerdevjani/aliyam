import type { LocalSqliteStore } from "./db.js";

export interface SyncPushResult {
  pushedCount: number;
  acceptedCount: number;
  duplicateCount: number;
}

/**
 * Pushes unsynced outbox events from the local SQLite database to the Cloud API
 * and marks acknowledged events as synced.
 */
export async function syncPendingOutboxToCloud(params: {
  store: LocalSqliteStore;
  cloudApiBaseUrl: string;
  restaurantId: string;
  counterId: string;
  fetchImpl?: typeof fetch;
}): Promise<SyncPushResult> {
  const pending = params.store.getUnsyncedEvents(params.restaurantId);
  if (pending.length === 0) {
    return { pushedCount: 0, acceptedCount: 0, duplicateCount: 0 };
  }

  const doFetch = params.fetchImpl ?? fetch;
  const response = await doFetch(`${params.cloudApiBaseUrl.replace(/\/+$/, "")}/api/sync/push`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      restaurantId: params.restaurantId,
      counterId: params.counterId,
      events: pending,
    }),
  });

  if (!response.ok) {
    throw new Error(`Cloud sync push failed with HTTP ${response.status}`);
  }

  const data = (await response.json()) as {
    acceptedIds: string[];
    acceptedCount: number;
    duplicateCount: number;
  };

  // Mark both newly accepted and already-received duplicates as synced locally
  const syncedIds = pending.map((e) => e.eventId);
  params.store.markEventsSynced(syncedIds);

  return {
    pushedCount: pending.length,
    acceptedCount: data.acceptedCount,
    duplicateCount: data.duplicateCount,
  };
}
