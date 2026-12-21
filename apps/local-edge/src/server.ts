import os from "node:os";
import path from "node:path";
import Fastify, { type FastifyInstance } from "fastify";
import type { FinalizedBill } from "@yam/domain-core";
import { createRotatingSqliteBackup } from "./backup.js";
import { LocalSqliteStore } from "./db.js";
import { sendToLanThermalPrinter } from "./printer.js";
import { syncPendingOutboxToCloud } from "./sync.js";

function getLanAddresses(): string[] {
  const nets = os.networkInterfaces();
  const addrs: string[] = [];
  for (const entries of Object.values(nets)) {
    for (const info of entries ?? []) {
      if (info.family === "IPv4" && !info.internal) {
        addrs.push(info.address);
      }
    }
  }
  return addrs;
}

export function buildLocalEdgeServer(options: {
  store: LocalSqliteStore;
  backupDir: string;
  cloudApiBaseUrl?: string;
  port?: number;
}): FastifyInstance {
  const app = Fastify({ logger: false });
  const port = options.port ?? 4321;

  app.get("/local/health", async () => ({
    mode: "LOCAL_PC_LAN_HUB",
    dbPath: options.store.dbPath,
    lanUrls: getLanAddresses().map((ip) => `http://${ip}:${port}`),
    timestamp: new Date().toISOString(),
  }));

  app.get<{ Params: { restaurantId: string } }>(
    "/local/:restaurantId/sync-health",
    async (request) => options.store.getQueueHealth(request.params.restaurantId),
  );

  app.post<{ Body: FinalizedBill }>("/local/bills", async (request, reply) => {
    const outbox = options.store.saveBillWithOutbox(request.body);
    return reply.code(201).send({ saved: true, eventId: outbox.eventId });
  });

  app.post<{ Body: { host: string; port?: number; plainText: string; openCashDrawer?: boolean } }>(
    "/local/print/lan",
    async (request, reply) => {
      try {
        await sendToLanThermalPrinter(request.body);
        return { printed: true };
      } catch (err) {
        return reply.code(502).send({ error: err instanceof Error ? err.message : String(err) });
      }
    },
  );

  app.post("/local/backup", async () => {
    return createRotatingSqliteBackup({
      dbPath: options.store.dbPath,
      backupDir: options.backupDir,
    });
  });

  app.post<{ Body: { restaurantId: string; counterId: string } }>(
    "/local/sync/now",
    async (request, reply) => {
      if (!options.cloudApiBaseUrl) {
        return reply.code(400).send({ error: "Standalone offline mode: no cloudApiBaseUrl configured." });
      }
      return syncPendingOutboxToCloud({
        store: options.store,
        cloudApiBaseUrl: options.cloudApiBaseUrl,
        restaurantId: request.body.restaurantId,
        counterId: request.body.counterId,
      });
    },
  );

  return app;
}

if (import.meta.url === `file://${process.argv[1]?.replace(/\\/g, "/")}`) {
  const port = Number(process.env.LOCAL_EDGE_PORT ?? 4321);
  const dataDir = process.env.YAM_DATA_DIR ?? path.resolve(process.cwd(), "local-data");
  const store = new LocalSqliteStore(path.join(dataDir, "pos.sqlite"));
  const app = buildLocalEdgeServer({
    store,
    backupDir: path.join(dataDir, "backups"),
    cloudApiBaseUrl: process.env.CLOUD_API_URL,
    port,
  });
  app.listen({ port, host: "0.0.0.0" }).then(() => {
    console.log(`YAM Local Edge LAN Hub listening on http://0.0.0.0:${port}`);
  });
}
