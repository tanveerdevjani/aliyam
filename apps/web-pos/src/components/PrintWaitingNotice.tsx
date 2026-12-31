import React, { useState } from "react";
import { cancelWaitingSlips, takeUnsentPages, usePrintStatus, type PrintPage } from "../printing";

/** Only shows when slips cannot reach a printer. They print by themselves once it is back. */
export function PrintWaitingNotice({ onPrintInBrowser }: { onPrintInBrowser: (pages: PrintPage[]) => void }) {
  const { helper, waiting } = usePrintStatus();
  const [dismissedKey, setDismissedKey] = useState<string | null>(null);
  const stuck = waiting.filter((w) => w.problem);
  const stuckKey = stuck.map((w) => w.id).join(",");
  if (stuck.length === 0 || dismissedKey === stuckKey) return null;
  const first = stuck[0];
  return (
    <div className="notice-warn print-waiting" role="status">
      <strong>
        {waiting.length} slip{waiting.length > 1 ? "s" : ""} waiting to print
      </strong>
      <div>
        {first.printer ? `${first.printer}: ` : ""}
        {first.problem}. {waiting.length > 1 ? "They print" : "It prints"} automatically once this is fixed.
      </div>
      <div style={{ display: "flex", gap: 6, marginTop: 6, flexWrap: "wrap" }}>
        {helper === "MISSING" && (
          <button type="button" className="btn btn-sm" onClick={() => onPrintInBrowser(takeUnsentPages())}>
            Print through browser
          </button>
        )}
        <button
          type="button"
          className="btn btn-sm btn-danger-outline"
          onClick={() => {
            if (window.confirm("Throw away the waiting slips? They will not be printed.")) void cancelWaitingSlips();
          }}
        >
          Clear waiting slips
        </button>
        <button type="button" className="btn btn-sm" onClick={() => setDismissedKey(stuckKey)}>
          Close
        </button>
      </div>
    </div>
  );
}
