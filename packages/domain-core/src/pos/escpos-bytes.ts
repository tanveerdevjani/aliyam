/**
 * Raw ESC/POS binary command builder for silent 80mm/58mm USB & LAN thermal printers.
 * Avoids browser print dialogs and supports RJ11 cash drawer kick pulses.
 */
export const ESCPOS = {
  INIT: new Uint8Array([0x1b, 0x40]),
  ALIGN_LEFT: new Uint8Array([0x1b, 0x61, 0x00]),
  ALIGN_CENTER: new Uint8Array([0x1b, 0x61, 0x01]),
  BOLD_ON: new Uint8Array([0x1b, 0x45, 0x01]),
  BOLD_OFF: new Uint8Array([0x1b, 0x45, 0x00]),
  FEED_3_LINES: new Uint8Array([0x1b, 0x64, 0x03]),
  PARTIAL_CUT: new Uint8Array([0x1d, 0x56, 0x42, 0x00]),
  // Standard RJ11 Cash Drawer Kick Pulse (Pin 2, 50ms on, 500ms off)
  CASH_DRAWER_KICK: new Uint8Array([0x1b, 0x70, 0x00, 0x19, 0xfa]),
} as const;

/**
 * Encodes a rendered thermal receipt/KOT string into a ready-to-send ESC/POS byte buffer.
 */
export function buildEscPosPayload(
  plainText: string,
  options?: { cutPaper?: boolean; openCashDrawer?: boolean },
): Uint8Array {
  const encoder = new TextEncoder();
  const chunks: Uint8Array[] = [
    ESCPOS.INIT,
    ESCPOS.ALIGN_LEFT,
    encoder.encode(plainText + "\n"),
    ESCPOS.FEED_3_LINES,
  ];
  if (options?.cutPaper !== false) {
    chunks.push(ESCPOS.PARTIAL_CUT);
  }
  if (options?.openCashDrawer) {
    chunks.push(ESCPOS.CASH_DRAWER_KICK);
  }

  const totalLength = chunks.reduce((sum, c) => sum + c.length, 0);
  const out = new Uint8Array(totalLength);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return out;
}
