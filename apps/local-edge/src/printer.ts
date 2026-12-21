import net from "node:net";
import { buildEscPosPayload } from "@yam/domain-core";

/**
 * Sends raw ESC/POS bytes directly to a LAN/Ethernet thermal printer (default port 9100).
 * No browser print dialogs; supports optional RJ11 cash drawer kick pulse.
 */
export function sendToLanThermalPrinter(params: {
  host: string;
  port?: number;
  plainText: string;
  cutPaper?: boolean;
  openCashDrawer?: boolean;
  timeoutMs?: number;
}): Promise<void> {
  const payload = buildEscPosPayload(params.plainText, {
    cutPaper: params.cutPaper,
    openCashDrawer: params.openCashDrawer,
  });

  return new Promise((resolve, reject) => {
    const socket = net.createConnection({
      host: params.host,
      port: params.port ?? 9100,
      timeout: params.timeoutMs ?? 5000,
    });

    socket.on("connect", () => {
      socket.write(payload, (err) => {
        if (err) {
          socket.destroy();
          reject(err);
          return;
        }
        socket.end();
        resolve();
      });
    });

    socket.on("timeout", () => {
      socket.destroy();
      reject(new Error(`Printer ${params.host}:${params.port ?? 9100} timed out`));
    });

    socket.on("error", (err) => {
      socket.destroy();
      reject(err);
    });
  });
}
