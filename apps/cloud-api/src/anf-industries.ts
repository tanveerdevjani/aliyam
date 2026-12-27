import { createHmac, randomBytes, randomUUID, scryptSync, timingSafeEqual } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";

/** ANF Industries: production requests for the two PCB machines. Separate from the POS data. */
const BASE = "/apps/anfindustries";
const API = `${BASE}/api`;

const MACHINES = ["MCPCB", "FLEX"] as const;
const CCTS = ["CW", "NW", "WW", "3IN1"] as const;
const PRIORITIES = ["CRITICAL", "URGENT", "MEDIUM", "LOW"] as const;

type Machine = (typeof MACHINES)[number];
type Cct = (typeof CCTS)[number];
type Priority = (typeof PRIORITIES)[number];
type Role = "ADMIN" | "MANAGER" | "PRODUCTION";
type Status = "NEW" | "IN_PROGRESS" | "PARTIAL" | "DONE";

interface Item {
  id: string;
  machine: Machine;
  name: string;
}

interface ProductionRequest {
  id: string;
  number: number;
  machine: Machine;
  itemId: string;
  /** Copied from the item, so removing an item never breaks an open request */
  itemName: string;
  cct: Cct;
  qty: number;
  doneQty: number;
  status: Status;
  priority: Priority;
  eta: string | null;
  customerName: string;
  note: string;
  createdAt: string;
  createdBy: string;
  editedAt: string | null;
  completedAt: string | null;
}

interface AnfState {
  secret: string;
  seq: number;
  items: Item[];
  requests: ProductionRequest[];
}

interface User {
  username: string;
  name: string;
  role: Role;
  /** scrypt, "salt:hash" */
  password: string;
}

const USERS: User[] = [
  {
    username: "admin",
    name: "Admin",
    role: "ADMIN",
    password: "d0df611facadc45d56a6fb2db0a7d881:fe0145427eb683844281b3ea9cccef9747d725c79b1f4d47fb17d1575b6ebbb6",
  },
  {
    username: "manager",
    name: "Manager",
    role: "MANAGER",
    password: "af11808335452e49e3170cf778ecde8a:aaeb34d2ee392a9b799c1ba41bab578bc350aa3aa8edbfb6fd02f52abb7962d7",
  },
  {
    username: "production",
    name: "Production",
    role: "PRODUCTION",
    password: "32950a36738df485c036ee185b161c7f:bee64843b0d6d55e99dd8d22dc21cd585839857ad5e486b5cdd3dd18099b265a",
  },
];

const DEFAULT_ITEMS: Record<Machine, string[]> = {
  MCPCB: [
    "8W Round 60 LED 4 Inch",
    "8W Square 60 LED 4 Inch",
    "12W Round 126 LED 5 Inch",
    "12W Square 126 LED 5 Inch",
    "12W Round 91 LED 5 Inch",
    "12W Square 104 LED 5 Inch",
    "15W Round 112 LED 5 Inch",
    "15W Square 112 LED 5 Inch",
    "15W Round 125 LED 6 Inch",
    "15W Square 125 LED 6 Inch",
    "15W Round 153 LED 6 Inch",
    "15W Square 153 LED 6 Inch",
    "15W Round 128 LED 6 Inch",
    "15W Square 128 LED 6 Inch",
    "22W Round 168 LED 6 Inch",
    "22W Square 168 LED 6 Inch",
    "22W Round 192 LED 8 Inch",
    "22W Square 192 LED 8 Inch",
  ],
  FLEX: [
    "6W Round 288 mm 4 Inch - 30 LED Qty",
    "6W Square 331 mm 4 Inch - 30 LED Qty",
    "12W Round 438 mm 6 Inch - 60 LED Qty",
    "12W Square 525 mm 6 Inch - 60 LED Qty",
    "18W Round 591 mm 8 Inch - 90 LED Qty",
    "18W Square 726 mm 8 Inch - 90 LED Qty",
    "8W Round 288 mm 4 Inch - 40 LED Qty",
    "8W Square 331 mm 4 Inch - 40 LED Qty",
    "15W Round 438 mm 6 Inch - 75 LED Qty",
    "15W Square 525 mm 6 Inch - 75 LED Qty",
    "22W Round 591 mm 8 Inch - 110 LED Qty",
    "22W Square 726 mm 8 Inch - 110 LED Qty",
    "12W Round 336 mm 5 Inch - 60 LED Qty",
    "12W Square 438 mm 5 Inch - 60 LED Qty",
    "18W Round 500 mm 7 Inch - 90 LED Qty",
    "18W Square 610 mm 7 Inch - 90 LED Qty",
    "24W Round 414 mm 1x1 - 120 LED Qty",
    "24W Square 507 mm 1x1 - 120 LED Qty",
    "30W Square 507 mm 1x1 - 150 LED Qty",
  ],
};

const DAY_MS = 86_400_000;
const KEEP_DONE_MS = 2 * DAY_MS;
const SESSION_MS = 60 * DAY_MS;
const COOKIE = "anf_session";
const MAX_QTY = 1_000_000;

class AnfStore {
  private readonly file: string | null;
  readonly state: AnfState;

  constructor() {
    this.file = process.env.VITEST
      ? null
      : path.join(process.env.YAM_DATA_DIR ?? path.resolve(process.cwd(), "data"), "anf-industries.json");
    this.state = this.load() ?? {
      secret: randomBytes(32).toString("hex"),
      seq: 0,
      items: MACHINES.flatMap((machine) => DEFAULT_ITEMS[machine].map((name) => ({ id: randomUUID(), machine, name }))),
      requests: [],
    };
    this.save();
  }

  private load(): AnfState | null {
    if (!this.file || !fs.existsSync(this.file)) return null;
    try {
      const parsed = JSON.parse(fs.readFileSync(this.file, "utf8")) as AnfState;
      if (!parsed.secret || !Array.isArray(parsed.items) || !Array.isArray(parsed.requests)) {
        throw new Error("unexpected contents");
      }
      return parsed;
    } catch (err) {
      // Keep the unreadable file for recovery instead of overwriting it
      const backup = `${this.file}.corrupt-${Date.now()}`;
      fs.renameSync(this.file, backup);
      console.error(`ANF data file could not be read; moved to ${backup}`, err);
      return null;
    }
  }

  save(): void {
    if (!this.file) return;
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const tmp = `${this.file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(this.state, null, 2), { encoding: "utf8", mode: 0o600 });
    fs.renameSync(tmp, this.file);
  }

  /** Finished requests disappear two days after completion; open ones stay forever. */
  dropOldRequests(): void {
    const limit = Date.now() - KEEP_DONE_MS;
    const kept = this.state.requests.filter((r) => !r.completedAt || Date.parse(r.completedAt) > limit);
    if (kept.length !== this.state.requests.length) {
      this.state.requests = kept;
      this.save();
    }
  }
}

class InputError extends Error {}

function oneOf<T extends string>(value: unknown, allowed: readonly T[], label: string): T {
  if (!allowed.includes(value as T)) throw new InputError(`Please choose a valid ${label}.`);
  return value as T;
}

function wholeNumber(value: unknown, min: number, label: string): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < min || value > MAX_QTY) {
    throw new InputError(`${label} must be a whole number from ${min} to ${MAX_QTY}.`);
  }
  return value;
}

function text(value: unknown, max: number, label: string): string {
  if (typeof value !== "string") throw new InputError(`${label} is not valid.`);
  const trimmed = value.trim();
  if (trimmed.length > max) throw new InputError(`${label} can be at most ${max} characters.`);
  return trimmed;
}

function parseEta(value: unknown): string | null {
  if (value === null || value === undefined || value === "") return null;
  const time = typeof value === "string" ? Date.parse(value) : NaN;
  if (Number.isNaN(time)) throw new InputError("The ETA is not a valid date.");
  return new Date(time).toISOString();
}

function setProgress(r: ProductionRequest, doneQty: number): void {
  r.doneQty = Math.min(doneQty, r.qty);
  r.status = r.doneQty >= r.qty ? "DONE" : r.doneQty > 0 ? "PARTIAL" : "IN_PROGRESS";
  r.completedAt = r.status === "DONE" ? (r.completedAt ?? new Date().toISOString()) : null;
}

export function registerAnfRoutes(app: FastifyInstance): void {
  const store = new AnfStore();
  const failures = new Map<string, { count: number; until: number }>();

  const sign = (user: User, issued: number) =>
    createHmac("sha256", store.state.secret + user.password).update(`${user.username}.${issued}`).digest("hex");

  function setSession(request: FastifyRequest, reply: FastifyReply, value: string, maxAgeMs: number): void {
    const secure = request.headers["x-forwarded-proto"] === "https" ? "; Secure" : "";
    reply.header(
      "Set-Cookie",
      `${COOKIE}=${value}; Path=${BASE}; Max-Age=${Math.floor(maxAgeMs / 1000)}; HttpOnly; SameSite=Strict${secure}`,
    );
  }

  function startSession(request: FastifyRequest, reply: FastifyReply, user: User): void {
    const issued = Date.now();
    setSession(request, reply, `${user.username}.${issued}.${sign(user, issued)}`, SESSION_MS);
  }

  /** Returns the signed-in user, or sends 401/403 and returns null. */
  function authorize(request: FastifyRequest, reply: FastifyReply, roles?: Role[]): User | null {
    const raw = (request.headers.cookie ?? "")
      .split(";")
      .map((c) => c.trim())
      .find((c) => c.startsWith(`${COOKIE}=`))
      ?.slice(COOKIE.length + 1);
    const [username, issuedText, signature] = (raw ?? "").split(".");
    const user = USERS.find((u) => u.username === username);
    const age = Date.now() - Number(issuedText);
    if (user && signature && age >= 0 && age < SESSION_MS) {
      const expected = Buffer.from(sign(user, Number(issuedText)));
      const given = Buffer.from(signature);
      if (expected.length === given.length && timingSafeEqual(expected, given)) {
        if (roles && !roles.includes(user.role)) {
          reply.code(403).send({ error: "Your login is not allowed to do this." });
          return null;
        }
        // The production screen is never signed out while it is in use
        if (age > DAY_MS) startSession(request, reply, user);
        return user;
      }
    }
    reply.code(401).send({ error: "Please sign in." });
    return null;
  }

  function snapshot(user: User) {
    store.dropOldRequests();
    return {
      user: { username: user.username, name: user.name, role: user.role },
      items: store.state.items,
      requests: store.state.requests,
    };
  }

  /** Runs a change and answers with the new state, or a readable 400. */
  function change(reply: FastifyReply, user: User, action: () => void) {
    try {
      action();
    } catch (err) {
      if (err instanceof InputError) return reply.code(400).send({ error: err.message });
      throw err;
    }
    store.save();
    return reply.send(snapshot(user));
  }

  function findRequest(id: string): ProductionRequest {
    const found = store.state.requests.find((r) => r.id === id);
    if (!found) throw new InputError("This request no longer exists.");
    return found;
  }

  function findItem(id: unknown): Item {
    const found = store.state.items.find((i) => i.id === id);
    if (!found) throw new InputError("Please choose an item from the list.");
    return found;
  }

  app.post<{ Body: { username?: unknown; password?: unknown } | null }>(`${API}/login`, async (request, reply) => {
    // Caddy is the only way in and puts the real client address last
    const ip = String(request.headers["x-forwarded-for"] ?? request.ip).split(",").pop()!.trim();
    const now = Date.now();
    for (const [key, entry] of failures) if (entry.until < now) failures.delete(key);
    const failed = failures.get(ip);
    if (failed && failed.count >= 10) {
      return reply.code(429).send({ error: "Too many wrong attempts. Please try again in 15 minutes." });
    }

    const username = String(request.body?.username ?? "").trim().toLowerCase();
    const password = String(request.body?.password ?? "").slice(0, 200);
    const user = USERS.find((u) => u.username === username);
    const [salt, hash] = (user ?? USERS[0]).password.split(":");
    const matches = timingSafeEqual(scryptSync(password, salt, 32), Buffer.from(hash, "hex"));
    if (!user || !matches) {
      failures.set(ip, { count: (failed?.count ?? 0) + 1, until: now + 15 * 60_000 });
      return reply.code(401).send({ error: "Wrong username or password." });
    }
    failures.delete(ip);
    startSession(request, reply, user);
    return snapshot(user);
  });

  app.post(`${API}/logout`, async (request, reply) => {
    setSession(request, reply, "", 0);
    return { ok: true };
  });

  app.get(`${API}/state`, async (request, reply) => {
    const user = authorize(request, reply);
    if (!user) return reply;
    reply.header("Cache-Control", "no-store");
    return snapshot(user);
  });

  // One request per colour, so production can finish each colour on its own
  app.post<{ Body: Record<string, unknown> | null }>(`${API}/requests`, async (request, reply) => {
    const user = authorize(request, reply, ["ADMIN", "MANAGER"]);
    if (!user) return reply;
    return change(reply, user, () => {
      const body = request.body ?? {};
      const item = findItem(body.itemId);
      const priority = oneOf(body.priority, PRIORITIES, "urgency");
      const eta = parseEta(body.eta);
      const customerName = text(body.customerName ?? "", 120, "Customer name");
      const note = text(body.note ?? "", 300, "The note");
      const quantities = (body.quantities ?? {}) as Record<string, unknown>;
      const lines = CCTS.filter((cct) => quantities[cct] !== undefined).map((cct) => ({
        cct,
        qty: wholeNumber(quantities[cct], 1, `${cct} quantity`),
      }));
      if (lines.length === 0) throw new InputError("Enter a quantity for at least one colour.");
      for (const { cct, qty } of lines) {
        store.state.seq += 1;
        store.state.requests.push({
          id: randomUUID(),
          number: store.state.seq,
          machine: item.machine,
          itemId: item.id,
          itemName: item.name,
          cct,
          qty,
          doneQty: 0,
          status: "NEW",
          priority,
          eta,
          customerName,
          note,
          createdAt: new Date().toISOString(),
          createdBy: user.name,
          editedAt: null,
          completedAt: null,
        });
      }
    });
  });

  app.put<{ Params: { id: string }; Body: Record<string, unknown> | null }>(
    `${API}/requests/:id`,
    async (request, reply) => {
      const user = authorize(request, reply, ["ADMIN", "MANAGER"]);
      if (!user) return reply;
      return change(reply, user, () => {
        const body = request.body ?? {};
        const r = findRequest(request.params.id);
        if (r.status === "DONE") throw new InputError("Production has already finished this request.");
        // The item may have been removed from the list since; keeping it is still fine
        const item = body.itemId === r.itemId ? null : findItem(body.itemId);
        const cct = oneOf(body.cct, CCTS, "colour");
        const qty = wholeNumber(body.qty, 1, "Quantity");
        const priority = oneOf(body.priority, PRIORITIES, "urgency");
        const eta = parseEta(body.eta);
        const customerName = text(body.customerName ?? "", 120, "Customer name");
        const note = text(body.note ?? "", 300, "The note");
        if (r.doneQty > 0 && (item || cct !== r.cct)) {
          throw new InputError("Some pieces are already made, so the item and colour cannot change. Place a new request.");
        }
        if (qty < r.doneQty) throw new InputError(`${r.doneQty} pieces are already made. Quantity cannot be lower.`);
        if (item) Object.assign(r, { itemId: item.id, itemName: item.name, machine: item.machine });
        Object.assign(r, { cct, qty, priority, eta, customerName, note, editedAt: new Date().toISOString() });
        if (r.status !== "NEW") setProgress(r, r.doneQty);
      });
    },
  );

  app.delete<{ Params: { id: string } }>(`${API}/requests/:id`, async (request, reply) => {
    const user = authorize(request, reply, ["ADMIN", "MANAGER"]);
    if (!user) return reply;
    return change(reply, user, () => {
      const r = findRequest(request.params.id);
      store.state.requests = store.state.requests.filter((x) => x !== r);
    });
  });

  // Total made so far: 0 = started, part of the quantity = partial, full quantity = done
  app.post<{ Params: { id: string }; Body: { doneQty?: unknown } | null }>(
    `${API}/requests/:id/progress`,
    async (request, reply) => {
      const user = authorize(request, reply);
      if (!user) return reply;
      return change(reply, user, () => {
        setProgress(findRequest(request.params.id), wholeNumber(request.body?.doneQty, 0, "Pieces made"));
      });
    },
  );

  app.post<{ Body: Record<string, unknown> | null }>(`${API}/items`, async (request, reply) => {
    const user = authorize(request, reply, ["ADMIN"]);
    if (!user) return reply;
    return change(reply, user, () => {
      const machine = oneOf(request.body?.machine, MACHINES, "machine");
      const name = text(request.body?.name ?? "", 100, "The item name").replace(/\s+/g, " ");
      if (!name) throw new InputError("Enter the item name.");
      if (store.state.items.some((i) => i.machine === machine && i.name.toLowerCase() === name.toLowerCase())) {
        throw new InputError("This item is already in the list.");
      }
      store.state.items.push({ id: randomUUID(), machine, name });
    });
  });

  app.delete<{ Params: { id: string } }>(`${API}/items/:id`, async (request, reply) => {
    const user = authorize(request, reply, ["ADMIN"]);
    if (!user) return reply;
    return change(reply, user, () => {
      const item = findItem(request.params.id);
      store.state.items = store.state.items.filter((i) => i !== item);
    });
  });
}
