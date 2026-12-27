import { afterEach, describe, expect, it, vi } from "vitest";
import { buildApp } from "./server.js";

const API = "/apps/anfindustries/api";
type App = ReturnType<typeof buildApp>;

async function login(app: App, username: string, password: string) {
  const res = await app.inject({ method: "POST", url: `${API}/login`, payload: { username, password } });
  return { res, cookie: String(res.headers["set-cookie"] ?? "").split(";")[0] };
}

async function setup() {
  const app = buildApp();
  const admin = (await login(app, "admin", "admin@anf123")).cookie;
  const production = (await login(app, "production", "production@anf")).cookie;
  const call = (cookie: string, method: "GET" | "POST" | "PUT" | "DELETE", url: string, payload?: object) =>
    app.inject({ method, url: API + url, headers: { cookie }, payload });
  const state = (await call(admin, "GET", "/state")).json();
  return { app, admin, production, call, items: state.items as Array<{ id: string; machine: string; name: string }> };
}

const order = (itemId: string, extra: object = {}) => ({
  itemId,
  priority: "URGENT",
  eta: "2030-01-01T10:00:00.000Z",
  note: "",
  quantities: { CW: 500 },
  ...extra,
});

describe("ANF Industries production requests", () => {
  afterEach(() => vi.useRealTimers());

  it("accepts the three logins and refuses everything else", async () => {
    const app = buildApp();
    expect((await login(app, "admin", "admin@anf123")).res.json().user.role).toBe("ADMIN");
    expect((await login(app, "manager", "manager@anf")).res.json().user.role).toBe("MANAGER");
    expect((await login(app, "production", "production@anf")).res.json().user.role).toBe("PRODUCTION");
    expect((await login(app, "admin", "production@anf")).res.statusCode).toBe(401);
    expect((await app.inject({ method: "GET", url: `${API}/state` })).statusCode).toBe(401);
    const forged = await app.inject({
      method: "GET",
      url: `${API}/state`,
      headers: { cookie: `anf_session=admin.${Date.now()}.${"0".repeat(64)}` },
    });
    expect(forged.statusCode).toBe(401);
  });

  it("blocks password guessing after 10 wrong attempts", async () => {
    const app = buildApp();
    for (let i = 0; i < 10; i++) await login(app, "admin", "wrong");
    expect((await login(app, "admin", "admin@anf123")).res.statusCode).toBe(429);
  });

  it("starts with all listed items", async () => {
    const { items } = await setup();
    expect(items.filter((i) => i.machine === "MCPCB")).toHaveLength(18);
    expect(items.filter((i) => i.machine === "FLEX")).toHaveLength(19);
  });

  it("creates one request per colour and tracks start, partial and done", async () => {
    const { admin, production, call, items } = await setup();
    const placed = await call(admin, "POST", "/requests", order(items[0].id, { quantities: { CW: 500, "3IN1": 200 } }));
    const [first, second] = placed.json().requests;
    expect([first.cct, second.cct]).toEqual(["CW", "3IN1"]);

    const progress = async (doneQty: number) =>
      (await call(production, "POST", `/requests/${first.id}/progress`, { doneQty })).json().requests[0];
    expect((await progress(0)).status).toBe("IN_PROGRESS");
    expect(await progress(120)).toMatchObject({ status: "PARTIAL", doneQty: 120, completedAt: null });

    const body = { itemId: first.itemId, cct: "CW", priority: "CRITICAL", eta: null, note: "rush" };
    expect((await call(admin, "PUT", `/requests/${first.id}`, { ...body, qty: 100 })).statusCode).toBe(400);
    expect((await call(admin, "PUT", `/requests/${first.id}`, { ...body, qty: 600, cct: "WW" })).statusCode).toBe(400);
    const edited = (await call(admin, "PUT", `/requests/${first.id}`, { ...body, qty: 600 })).json().requests[0];
    expect(edited).toMatchObject({ qty: 600, doneQty: 120, priority: "CRITICAL", status: "PARTIAL" });

    // Production pressed "done" on the old quantity: the added pieces stay open
    expect(await progress(500)).toMatchObject({ status: "PARTIAL", doneQty: 500 });
    expect(await progress(600)).toMatchObject({ status: "DONE" });
    expect((await call(admin, "PUT", `/requests/${first.id}`, { ...body, qty: 700 })).statusCode).toBe(400);
  });

  it("removes finished requests after 2 days and keeps open ones", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const { admin, call, items } = await setup();
    const placed = await call(admin, "POST", "/requests", order(items[0].id, { quantities: { CW: 10, WW: 20 } }));
    await call(admin, "POST", `/requests/${placed.json().requests[0].id}/progress`, { doneQty: 10 });
    const count = async () => (await call(admin, "GET", "/state")).json().requests.length;
    vi.setSystemTime(Date.now() + 47 * 3_600_000);
    expect(await count()).toBe(2);
    vi.setSystemTime(Date.now() + 2 * 3_600_000);
    expect(await count()).toBe(1);
  });

  it("limits what production and manager can do", async () => {
    const { app, admin, production, call, items } = await setup();
    const manager = (await login(app, "manager", "manager@anf")).cookie;
    expect((await call(production, "POST", "/requests", order(items[0].id))).statusCode).toBe(403);
    expect((await call(production, "DELETE", `/items/${items[0].id}`)).statusCode).toBe(403);
    expect((await call(manager, "POST", "/requests", order(items[0].id))).statusCode).toBe(200);
    expect((await call(manager, "POST", "/items", { machine: "FLEX", name: "X" })).statusCode).toBe(403);
    expect((await call(admin, "POST", "/items", { machine: "FLEX", name: "36W Test" })).json().items).toHaveLength(38);
    // Removing an item leaves its open request in place
    expect((await call(admin, "DELETE", `/items/${items[0].id}`)).json().requests[0].itemName).toBe(items[0].name);
  });

  it("rejects bad input", async () => {
    const { admin, call, items } = await setup();
    for (const extra of [{ quantities: {} }, { quantities: { CW: 1.5 } }, { quantities: { CW: -1 } }, { priority: "X" }, { eta: "soon" }]) {
      expect((await call(admin, "POST", "/requests", order(items[0].id, extra))).statusCode).toBe(400);
    }
  });
});
