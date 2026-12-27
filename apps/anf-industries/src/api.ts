export type Machine = "MCPCB" | "FLEX";
export type Cct = "CW" | "NW" | "WW" | "3IN1";
export type Priority = "CRITICAL" | "URGENT" | "MEDIUM" | "LOW";
export type Status = "NEW" | "IN_PROGRESS" | "PARTIAL" | "DONE";

export interface Item {
  id: string;
  machine: Machine;
  name: string;
}

export interface ProductionRequest {
  id: string;
  number: number;
  machine: Machine;
  itemId: string;
  itemName: string;
  cct: Cct;
  qty: number;
  doneQty: number;
  status: Status;
  priority: Priority;
  eta: string | null;
  customerName?: string;
  note: string;
  createdAt: string;
  createdBy: string;
  editedAt: string | null;
  completedAt: string | null;
}

export interface AnfState {
  user: { username: string; name: string; role: "ADMIN" | "MANAGER" | "PRODUCTION" };
  items: Item[];
  requests: ProductionRequest[];
}

export const MACHINES: Array<{ id: Machine; label: string }> = [
  { id: "MCPCB", label: "MCPCB" },
  { id: "FLEX", label: "Flexible PCB" },
];

export const CCTS: Array<{ id: Cct; label: string; name: string }> = [
  { id: "CW", label: "CW", name: "Cool white" },
  { id: "NW", label: "NW", name: "Neutral white" },
  { id: "WW", label: "WW", name: "Warm white" },
  { id: "3IN1", label: "3In1", name: "All three" },
];

export const PRIORITIES: Array<{ id: Priority; label: string }> = [
  { id: "CRITICAL", label: "Critical" },
  { id: "URGENT", label: "Urgent" },
  { id: "MEDIUM", label: "Medium" },
  { id: "LOW", label: "Low" },
];

export const STATUS_LABEL: Record<Status, string> = {
  NEW: "Not started",
  IN_PROGRESS: "In progress",
  PARTIAL: "Partly done",
  DONE: "Done",
};

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export async function api<T = AnfState>(method: "GET" | "POST" | "PUT" | "DELETE", path: string, body?: object): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${import.meta.env.BASE_URL}api${path}`, {
      method,
      headers: body ? { "Content-Type": "application/json" } : undefined,
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    throw new ApiError(0, "Cannot reach the server. Check the internet connection and try again.");
  }
  const data = (await res.json().catch(() => null)) as (T & { error?: string }) | null;
  if (!res.ok || !data) {
    throw new ApiError(res.status, data?.error ?? "The server is not responding properly. Please try again.");
  }
  return data;
}

/** Most urgent first, then the earliest ETA, then the oldest. */
export function byUrgency(a: ProductionRequest, b: ProductionRequest): number {
  const rank = (r: ProductionRequest) => PRIORITIES.findIndex((p) => p.id === r.priority);
  const eta = (r: ProductionRequest) => (r.eta ? Date.parse(r.eta) : Number.MAX_SAFE_INTEGER);
  return rank(a) - rank(b) || eta(a) - eta(b) || a.number - b.number;
}

/** Most urgent first (Critical -> Urgent -> Medium -> Low), then most recently finished. */
export function byFinishedUrgency(a: ProductionRequest, b: ProductionRequest): number {
  const rank = (r: ProductionRequest) => PRIORITIES.findIndex((p) => p.id === r.priority);
  return rank(a) - rank(b) || (b.completedAt ?? "").localeCompare(a.completedAt ?? "");
}

export function formatWhen(iso: string): string {
  const date = new Date(iso);
  const time = date.toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" });
  const dayStart = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const days = Math.round((dayStart(date) - dayStart(new Date())) / 86_400_000);
  if (days === 0) return `Today, ${time}`;
  if (days === 1) return `Tomorrow, ${time}`;
  if (days === -1) return `Yesterday, ${time}`;
  return `${date.toLocaleDateString("en-IN", { day: "numeric", month: "short" })}, ${time}`;
}

export const isLate = (r: ProductionRequest) => r.status !== "DONE" && r.eta !== null && Date.parse(r.eta) < Date.now();

export const pieces = (n: number) => n.toLocaleString("en-IN");
