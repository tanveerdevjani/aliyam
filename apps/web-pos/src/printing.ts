import { useSyncExternalStore } from "react";
import { getSlipColumns, type ThermalPaperWidth } from "@yam/domain-core";
import type { PrinterConfig, RestaurantWorkspace } from "./types";

/**
 * Printing without dialogs. Slips go to the ALIYAM Print Helper, a small program on the billing PC
 * (also started by the desktop app), which prints on USB/Windows and LAN printers and keeps slips
 * waiting while a printer is off. Until the helper has received a slip it stays in localStorage.
 * A device without the helper falls back to the browser's own print window.
 */
const HELPER_URL = "http://127.0.0.1:17391";
const QUEUE_KEY = "yam_pos_print_queue_v1";
const HELPER_SEEN_KEY = "yam_pos_print_helper_seen";
const IS_DESKTOP = import.meta.env.MODE === "desktop";

export const HELPER_DOWNLOAD_URL = `${import.meta.env.BASE_URL}downloads/AliyamPrintHelper.exe`;

/** One cut slip, already laid out for the printer it is meant for. */
export interface PrintPage {
  text: string;
  cols: number;
  paper: ThermalPaperWidth;
  /** Missing = print through the browser */
  printer?: PrinterConfig;
  openDrawer?: boolean;
}

export interface PrintSlip {
  title: string;
  pages: PrintPage[];
}

interface PrintJob {
  id: string;
  title: string;
  type: "WINDOWS" | "LAN";
  printerName?: string;
  host?: string;
  port?: number;
  text: string;
  cols: number;
  paperMm: number;
  cut: boolean;
  drawer: boolean;
}

export interface WaitingSlip {
  id: string;
  title: string;
  printer: string;
  problem: string | null;
}

export interface PrintStatus {
  helper: "UNKNOWN" | "RUNNING" | "MISSING";
  waiting: WaitingSlip[];
}

export interface WindowsPrinter {
  name: string;
  port: string;
  isVirtual: boolean;
  problem: string | null;
}

export function isDirectPrinter(p: PrinterConfig): boolean {
  return p.connectionType === "USB_SPOOLER"
    ? Boolean(p.windowsPrinterName)
    : p.connectionType === "LAN_TCP_9100" && Boolean(p.ipAddress);
}

/** KOTs use their station's printer, then an "all stations" one, then the bill printer. */
function pickPrinter(workspace: RestaurantWorkspace, kind: "BILL" | "KOT", station?: string): PrinterConfig | undefined {
  const direct = workspace.printers.filter(isDirectPrinter);
  const billing = direct.find((p) => p.role === "BILLING");
  if (kind === "BILL") return billing;
  const kot = direct.filter((p) => p.role === "KOT_STATION");
  return (
    kot.find((p) => p.station?.toUpperCase() === station?.toUpperCase()) ??
    kot.find((p) => p.station === "ALL") ??
    billing
  );
}

export function makePage(
  workspace: RestaurantWorkspace,
  kind: "BILL" | "KOT",
  render: (cols: number) => string,
  station?: string,
): PrintPage {
  const printer = pickPrinter(workspace, kind, station);
  return pageFor(workspace, kind, render, printer);
}

export function pageFor(
  workspace: RestaurantWorkspace,
  kind: "BILL" | "KOT",
  render: (cols: number) => string,
  printer: PrinterConfig | undefined,
): PrintPage {
  const s = workspace.restaurant.printSettings;
  const paper = printer?.paperWidth ?? s.paperWidth;
  const cols = getSlipColumns(paper, kind === "BILL" ? s.billSize : s.kotSize);
  return { text: render(cols), cols, paper, printer, openDrawer: kind === "BILL" && printer?.openCashDrawer };
}

// ------------------------------------------------------------------ Queue

let status: PrintStatus = { helper: "UNKNOWN", waiting: [] };
let helperJobs: WaitingSlip[] = [];
const listeners = new Set<() => void>();
let timer: number | undefined;
let sending = false;

function loadQueue(): PrintJob[] {
  try {
    const parsed = JSON.parse(window.localStorage.getItem(QUEUE_KEY) ?? "[]");
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveQueue(jobs: PrintJob[]) {
  window.localStorage.setItem(QUEUE_KEY, JSON.stringify(jobs));
}

function publish(helper: PrintStatus["helper"]) {
  const unsent = loadQueue().map((j) => ({
    id: j.id,
    title: j.title,
    printer: j.printerName ?? j.host ?? "",
    problem: helper === "MISSING" ? "Print helper is not running" : null,
  }));
  status = { helper, waiting: [...helperJobs, ...unsent.filter((u) => !helperJobs.some((h) => h.id === u.id))] };
  listeners.forEach((l) => l());
}

function helperSeen(): boolean {
  return IS_DESKTOP || window.localStorage.getItem(HELPER_SEEN_KEY) === "1";
}

async function callHelper<T>(path: string, body?: unknown, timeoutMs = 6000): Promise<T> {
  const res = await fetch(`${HELPER_URL}${path}`, {
    method: body ? "POST" : "GET",
    headers: body ? { "Content-Type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(timeoutMs),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error ?? `HTTP ${res.status}`);
  return data as T;
}

function received(data: { jobs: WaitingSlip[] }) {
  helperJobs = data.jobs;
  window.localStorage.setItem(HELPER_SEEN_KEY, "1");
}

/** Hands waiting slips to the helper in order, then watches until they are on paper. */
async function sync() {
  if (sending) return;
  sending = true;
  window.clearTimeout(timer);
  let helper: PrintStatus["helper"] = "RUNNING";
  try {
    for (let next = loadQueue()[0]; next; next = loadQueue()[0]) {
      received(await callHelper("/print", next));
      const sentId = next.id;
      saveQueue(loadQueue().filter((j) => j.id !== sentId));
    }
    received(await callHelper("/status"));
  } catch {
    helper = "MISSING";
    helperJobs = [];
  }
  sending = false;
  publish(helper);
  if (status.waiting.length > 0) timer = window.setTimeout(sync, 2000);
}

/** Is the helper reachable from this device? A long timeout leaves time to answer the browser's question. */
export async function checkHelper(timeoutMs = 60_000): Promise<boolean> {
  try {
    received(await callHelper("/status", undefined, timeoutMs));
    publish("RUNNING");
    return true;
  } catch {
    publish("MISSING");
    return false;
  }
}

export async function listWindowsPrinters(): Promise<WindowsPrinter[]> {
  const data = await callHelper<{ printers: WindowsPrinter[] }>("/printers", undefined, 20_000);
  return data.printers;
}

function toJob(title: string, page: PrintPage & { printer: PrinterConfig }): PrintJob {
  const p = page.printer;
  const lan = p.connectionType === "LAN_TCP_9100";
  return {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`,
    title,
    type: lan ? "LAN" : "WINDOWS",
    printerName: lan ? undefined : p.windowsPrinterName,
    host: lan ? p.ipAddress : undefined,
    port: lan ? p.port ?? 9100 : undefined,
    text: page.text,
    cols: page.cols,
    paperMm: page.paper === "58mm" ? 58 : 80,
    cut: p.autoCut,
    drawer: Boolean(page.openDrawer),
  };
}

/** Prints a slip. Pages that cannot go straight to a printer are given to `printInBrowser`. */
export async function printSlip(slip: PrintSlip, printInBrowser: (pages: PrintPage[]) => void): Promise<void> {
  const direct = slip.pages.filter((p): p is PrintPage & { printer: PrinterConfig } =>
    Boolean(p.printer && isDirectPrinter(p.printer)),
  );
  // A device that has never had the helper (a phone, another PC) must not collect slips it can never print
  if (direct.length > 0 && !helperSeen() && !(await checkHelper(2500))) {
    printInBrowser(slip.pages);
    return;
  }
  const browserPages = slip.pages.filter((p) => !direct.some((d) => d === p));
  if (browserPages.length > 0) printInBrowser(browserPages);
  if (direct.length > 0) {
    saveQueue([...loadQueue(), ...direct.map((p) => toJob(slip.title, p))]);
    void sync();
  }
}

export async function cancelWaitingSlips(): Promise<void> {
  const ids = status.waiting.map((w) => w.id);
  saveQueue(loadQueue().filter((j) => !ids.includes(j.id)));
  for (const id of ids) {
    try {
      received(await callHelper("/cancel", { id }));
    } catch {
      break;
    }
  }
  void sync();
}

/** Takes the slips this browser could not hand over, to print them through the browser instead. */
export function takeUnsentPages(): PrintPage[] {
  const jobs = loadQueue();
  saveQueue([]);
  publish(status.helper);
  return jobs.map((j) => ({ text: j.text, cols: j.cols, paper: j.paperMm === 58 ? "58mm" : "80mm" }));
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  // Slips left from before a restart go out as soon as the app opens
  if (listeners.size === 1 && (loadQueue().length > 0 || helperSeen())) void sync();
  return () => {
    listeners.delete(listener);
  };
}

export function usePrintStatus(): PrintStatus {
  return useSyncExternalStore(subscribe, () => status);
}
