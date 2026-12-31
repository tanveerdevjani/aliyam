import React, { useEffect, useState } from "react";
import {
  formatCurrency,
  formatLocalDateTime,
  renderAggregatorParcelSlip,
} from "@yam/domain-core";
import { hidesTime, kotPage, nextKot } from "../billing";
import { makePage, type PrintPage } from "../printing";
import type { KdsTicket, LiveOnlineOrder, RestaurantWorkspace } from "../types";

interface LiveOrdersViewProps {
  workspace: RestaurantWorkspace;
  onUpdate: (updater: (prev: RestaurantWorkspace) => RestaurantWorkspace) => void;
  onPrintSlip: (title: string, pages: PrintPage[]) => void;
}

export function LiveOrdersView({
  workspace,
  onUpdate,
  onPrintSlip,
}: LiveOrdersViewProps) {
  const up = workspace.restaurant.urbanPiper;
  const [filterStatus, setFilterStatus] = useState<"ACTIVE" | "COMPLETED" | "CANCELLED" | "ALL">("ACTIVE");
  const [channelFilter, setChannelFilter] = useState<"ALL" | "SWIGGY" | "ZOMATO">("ALL");
  const [datePreset, setDatePreset] = useState<"TODAY" | "YESTERDAY" | "LAST_7" | "ALL" | "CUSTOM">("TODAY");
  const [fromDate, setFromDate] = useState<string>(() => new Date().toISOString().slice(0, 10));
  const [toDate, setToDate] = useState<string>(() => new Date().toISOString().slice(0, 10));
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [syncError, setSyncError] = useState<string | null>(null);
  const [syncing, setSyncing] = useState(false);

  const liveOrders = workspace.liveOrders ?? [];

  async function fetchFromCloudApi() {
    if (!up?.cloudApiBaseUrl) return;
    setSyncing(true);
    setSyncError(null);
    try {
      const base = up.cloudApiBaseUrl.replace(/\/+$/, "");
      const res = await fetch(`${base}/pos/${encodeURIComponent(workspace.restaurant.slug)}/api/live-orders`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as { orders?: LiveOnlineOrder[] };
      if (Array.isArray(data.orders)) {
        onUpdate((prev) => {
          const existingById = new Map((prev.liveOrders ?? []).map((o) => [o.id, o]));
          const merged = data.orders!.map((incoming) => {
            const local = existingById.get(incoming.id);
            return local?.kotNumbers ? { ...incoming, kotNumbers: local.kotNumbers } : incoming;
          });
          // Keep any local simulated orders not on server
          for (const local of prev.liveOrders ?? []) {
            if (local.id.startsWith("sim-") && !merged.some((m) => m.id === local.id)) {
              merged.push(local);
            }
          }
          return { ...prev, liveOrders: merged };
        });
      }
    } catch (err) {
      setSyncError(`Cloud API poll failed: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setSyncing(false);
    }
  }

  useEffect(() => {
    if (!up?.enabled || !up?.cloudApiBaseUrl) return;
    fetchFromCloudApi();
    const timer = setInterval(fetchFromCloudApi, 8000);
    return () => clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [up?.enabled, up?.cloudApiBaseUrl, workspace.restaurant.slug]);

  function simulateOrder(channel: "SWIGGY" | "ZOMATO") {
    const sampleItems = workspace.menuItems.slice(0, 2);
    const items =
      sampleItems.length > 0
        ? sampleItems.map((m, idx) => ({
            sku: m.sku,
            name: m.name,
            quantity: idx === 0 ? 2 : 1,
            unitPrice: channel === "SWIGGY" ? m.prices.SWIGGY : m.prices.ZOMATO,
            modifiers: idx === 0 ? ["Less Spicy"] : undefined,
          }))
        : [{ sku: "DEMO-1", name: "Chicken Shawarma", quantity: 2, unitPrice: 160 }];

    const subtotal = items.reduce((s, i) => s + i.unitPrice * i.quantity, 0);
    const packagingCharge = 25;
    const order: LiveOnlineOrder = {
      id: `sim-${Date.now()}`,
      externalOrderId: `${channel === "SWIGGY" ? "SWG" : "ZMT"}-${Math.floor(100000 + Math.random() * 900000)}`,
      channel,
      status: "RELAYED",
      customerName: "Test Online Customer",
      customerPhone: "9876543210",
      instructions: "Pack chutney separately",
      items,
      subtotal,
      packagingCharge,
      taxAmount: 0,
      grandTotal: subtotal + packagingCharge,
      receivedAt: new Date().toISOString(),
    };

    onUpdate((prev) => ({
      ...prev,
      liveOrders: [order, ...(prev.liveOrders ?? [])],
    }));
  }

  function parcelSlipPage(order: LiveOnlineOrder, kotNumbers?: number[]): PrintPage {
    return makePage(workspace, "BILL", (width) => renderAggregatorParcelSlip({
      restaurantName: workspace.restaurant.name,
      headerLines: workspace.restaurant.receiptHeader,
      fssaiNumber: workspace.restaurant.fssai,
      gstin: workspace.restaurant.gstin,
      channel: order.channel,
      externalOrderId: order.externalOrderId,
      kotNumbers,
      receivedAt: order.receivedAt,
      hideTime: hidesTime(workspace, order.receivedAt),
      customerName: order.customerName,
      customerPhone: order.customerPhone,
      instructions: order.instructions,
      items: order.items.map((i) => ({
        name: i.name,
        quantity: i.quantity,
        unitPrice: i.unitPrice,
        note: i.modifiers?.join(", "),
      })),
      subtotal: order.subtotal,
      packagingCharge: order.packagingCharge,
      grandTotal: order.grandTotal,
      currency: workspace.restaurant.taxProfile.currency,
      width,
    }));
  }

  async function handleAccept(order: LiveOnlineOrder) {
    // 1. Notify cloud-api / UrbanPiper if configured and not simulated
    if (up?.cloudApiBaseUrl && !order.id.startsWith("sim-")) {
      try {
        const base = up.cloudApiBaseUrl.replace(/\/+$/, "");
        await fetch(
          `${base}/pos/${encodeURIComponent(workspace.restaurant.slug)}/api/live-orders/${encodeURIComponent(order.id)}/accept`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              credentials: up.apiKey
                ? {
                    environment: up.environment,
                    username: up.username,
                    apiKey: up.apiKey,
                    locationRefId: up.locationRefId,
                  }
                : undefined,
            }),
          },
        );
      } catch (err) {
        setSyncError(`Failed to notify UrbanPiper: ${err instanceof Error ? err.message : String(err)}`);
      }
    }

    // 2. Group items by kitchen station and generate KOTs
    const stationMap = new Map<string, typeof order.items>();
    for (const item of order.items) {
      const menuMatch = workspace.menuItems.find(
        (m) => m.sku === item.sku || m.name.toLowerCase() === item.name.toLowerCase(),
      );
      const station = menuMatch?.kitchenStation || "MAIN";
      const list = stationMap.get(station) ?? [];
      list.push(item);
      stationMap.set(station, list);
    }

    const kotStart = nextKot(workspace);
    let nextNumber = kotStart.number;
    const kotNumbers: number[] = [];
    const newKdsTickets: KdsTicket[] = [];
    const manualKotSlips: PrintPage[] = [];

    for (const [station, stationItems] of stationMap.entries()) {
      const kotNum = nextNumber++;
      kotNumbers.push(kotNum);
      const stationCfg = workspace.stations.find((s) => s.code === station);
      const sendToKds = workspace.restaurant.kdsEnabled && (stationCfg ? stationCfg.sendToKds : true);

      const kotSlip = kotPage(workspace, {
        kotId: `kot-${kotNum}-${station}`,
        kotNumber: kotNum,
        station,
        orderType: "DELIVERY",
        channel: order.channel,
        externalOrderId: order.externalOrderId,
        createdAt: new Date().toISOString(),
        items: stationItems.map((it) => ({
          name: it.name,
          deltaQty: it.quantity,
          kitchenNote: it.modifiers?.join(", "),
        })),
      });

      if (sendToKds) {
        newKdsTickets.push({
          id: `kds-${kotNum}-${station}-${Date.now()}`,
          outletSlug: workspace.restaurant.slug,
          kotNumber: kotNum,
          station,
          orderType: order.channel === "SWIGGY" ? "SWIGGY" : "ZOMATO",
          externalOrderId: order.externalOrderId,
          status: "NEW",
          createdAt: new Date().toISOString(),
          items: stationItems.map((it, idx) => ({
            id: `${kotNum}-${idx}`,
            name: it.name,
            qty: it.quantity,
            note: it.modifiers?.join(", "),
            done: false,
          })),
        });
      }
      if (!sendToKds || workspace.restaurant.printSettings.printKotWithKds) manualKotSlips.push(kotSlip);
    }

    onUpdate((prev) => ({
      ...prev,
      kotSeq: nextNumber,
      kotDate: kotStart.date,
      kdsTickets: [...newKdsTickets, ...prev.kdsTickets],
      liveOrders: (prev.liveOrders ?? []).map((o) =>
        o.id === order.id ? { ...o, status: "CONFIRMED", kotNumbers } : o,
      ),
    }));

    // 3. Print Parcel Bag Slip (+ any manual counter KOT slips)
    const parcelSlip = parcelSlipPage(order, kotNumbers);
    onPrintSlip(`${order.channel} #${order.externalOrderId} — Parcel Bag Slip`, [parcelSlip, ...manualKotSlips]);
  }

  async function handleReject(order: LiveOnlineOrder) {
    const reason = window.prompt(
      `Enter rejection reason for ${order.channel} #${order.externalOrderId}:`,
      "Item out of stock",
    );
    if (!reason) return;

    if (up?.cloudApiBaseUrl && !order.id.startsWith("sim-")) {
      try {
        const base = up.cloudApiBaseUrl.replace(/\/+$/, "");
        await fetch(
          `${base}/pos/${encodeURIComponent(workspace.restaurant.slug)}/api/live-orders/${encodeURIComponent(order.id)}/reject`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              reason,
              credentials: up.apiKey
                ? {
                    environment: up.environment,
                    username: up.username,
                    apiKey: up.apiKey,
                    locationRefId: up.locationRefId,
                  }
                : undefined,
            }),
          },
        );
      } catch (err) {
        setSyncError(`Failed to notify UrbanPiper: ${err instanceof Error ? err.message : String(err)}`);
      }
    }

    onUpdate((prev) => ({
      ...prev,
      liveOrders: (prev.liveOrders ?? []).map((o) =>
        o.id === order.id ? { ...o, status: "REJECTED", rejectionReason: reason } : o,
      ),
    }));
  }

  async function handleMarkReady(order: LiveOnlineOrder) {
    if (up?.cloudApiBaseUrl && !order.id.startsWith("sim-")) {
      try {
        const base = up.cloudApiBaseUrl.replace(/\/+$/, "");
        await fetch(
          `${base}/pos/${encodeURIComponent(workspace.restaurant.slug)}/api/live-orders/${encodeURIComponent(order.id)}/ready`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              credentials: up.apiKey
                ? {
                    environment: up.environment,
                    username: up.username,
                    apiKey: up.apiKey,
                    locationRefId: up.locationRefId,
                  }
                : undefined,
            }),
          },
        );
      } catch (err) {
        setSyncError(`Failed to notify UrbanPiper: ${err instanceof Error ? err.message : String(err)}`);
      }
    }

    onUpdate((prev) => ({
      ...prev,
      liveOrders: (prev.liveOrders ?? []).map((o) =>
        o.id === order.id ? { ...o, status: "READY" } : o,
      ),
    }));
  }

  function handleMarkDelivered(order: LiveOnlineOrder) {
    onUpdate((prev) => ({
      ...prev,
      liveOrders: (prev.liveOrders ?? []).map((o) =>
        o.id === order.id ? { ...o, status: "DELIVERED" } : o,
      ),
    }));
  }

  function applyDatePreset(preset: "TODAY" | "YESTERDAY" | "LAST_7" | "ALL") {
    setDatePreset(preset);
    const now = new Date();
    const todayStr = now.toISOString().slice(0, 10);
    if (preset === "TODAY") {
      setFromDate(todayStr);
      setToDate(todayStr);
    } else if (preset === "YESTERDAY") {
      const y = new Date(now);
      y.setDate(y.getDate() - 1);
      const yStr = y.toISOString().slice(0, 10);
      setFromDate(yStr);
      setToDate(yStr);
    } else if (preset === "LAST_7") {
      const d = new Date(now);
      d.setDate(d.getDate() - 6);
      setFromDate(d.toISOString().slice(0, 10));
      setToDate(todayStr);
    }
  }

  const filtered = liveOrders.filter((o) => {
    if (filterStatus === "ACTIVE") {
      if (!(o.status === "RELAYED" || o.status === "CONFIRMED" || o.status === "READY" || o.status === "RIDER_ASSIGNED")) {
        return false;
      }
    } else if (filterStatus === "COMPLETED") {
      if (!(o.status === "PICKED_UP" || o.status === "DELIVERED")) return false;
    } else if (filterStatus === "CANCELLED") {
      if (o.status !== "REJECTED") return false;
    }

    if (channelFilter !== "ALL" && o.channel !== channelFilter) return false;

    if (datePreset !== "ALL") {
      const orderDay = o.receivedAt.slice(0, 10);
      if (fromDate && orderDay < fromDate) return false;
      if (toDate && orderDay > toDate) return false;
    }

    if (searchQuery.trim()) {
      const q = searchQuery.trim().toLowerCase();
      const matchId = o.externalOrderId.toLowerCase().includes(q);
      const matchCustomer = o.customerName.toLowerCase().includes(q) || (o.customerPhone ?? "").toLowerCase().includes(q);
      const matchItem = o.items.some((i) => i.name.toLowerCase().includes(q));
      if (!matchId && !matchCustomer && !matchItem) return false;
    }

    return true;
  });

  const summary = filtered.reduce(
    (acc, o) => {
      acc.count += 1;
      if (o.status === "REJECTED") {
        acc.rejected += 1;
      } else {
        acc.totalValue += o.grandTotal;
        if (o.channel === "SWIGGY") acc.swiggyTotal += o.grandTotal;
        if (o.channel === "ZOMATO") acc.zomatoTotal += o.grandTotal;
      }
      return acc;
    },
    { count: 0, rejected: 0, swiggyTotal: 0, zomatoTotal: 0, totalValue: 0 },
  );

  const pendingCount = liveOrders.filter((o) => o.status === "RELAYED").length;
  const fmt = (n: number) => formatCurrency(n, workspace.restaurant.taxProfile.currency);

  return (
    <div className="panel">
      <div className="row between" style={{ marginBottom: 14, flexWrap: "wrap", gap: 10 }}>
        <div>
          <h2 style={{ margin: 0 }}>
            Live Online Orders — Swiggy & Zomato (via UrbanPiper)
            {pendingCount > 0 && (
              <span className="pill danger" style={{ marginLeft: 10 }}>
                {pendingCount} New
              </span>
            )}
          </h2>
          <p className="muted" style={{ margin: "4px 0 0" }}>
            Accept incoming orders to automatically route KOTs to Kitchen/Counters and print the Parcel Bag Slip.
          </p>
        </div>
        <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
          <button type="button" className="btn secondary" onClick={() => simulateOrder("SWIGGY")}>
            + Test Swiggy Order
          </button>
          <button type="button" className="btn secondary" onClick={() => simulateOrder("ZOMATO")}>
            + Test Zomato Order
          </button>
          {up?.cloudApiBaseUrl && (
            <button type="button" className="btn primary" onClick={fetchFromCloudApi} disabled={syncing}>
              {syncing ? "Syncing..." : "Refresh Live"}
            </button>
          )}
        </div>
      </div>

      {!up?.enabled && (
        <div className="card" style={{ marginBottom: 14, borderLeft: "4px solid #f59e0b" }}>
          <strong>UrbanPiper not connected yet.</strong> Go to <strong>Settings → UrbanPiper Integration</strong> to
          enter your UrbanPiper credentials, copy your Webhook URL, and bulk-upload your menu. You can still use the{" "}
          <em>Test Swiggy / Zomato Order</em> buttons above to test KOT & Parcel Bag printing.
        </div>
      )}

      {syncError && (
        <div className="card" style={{ marginBottom: 14, borderLeft: "4px solid #dc2626", color: "#b91c1c" }}>
          {syncError}
        </div>
      )}

      <div className="row" style={{ gap: 8, marginBottom: 10, flexWrap: "wrap", alignItems: "center" }}>
        {(["ACTIVE", "COMPLETED", "CANCELLED", "ALL"] as const).map((st) => (
          <button
            key={st}
            type="button"
            className={`btn ${filterStatus === st ? "primary" : "secondary"}`}
            onClick={() => setFilterStatus(st)}
          >
            {st}
          </button>
        ))}

        <select
          className="input"
          style={{ width: "auto" }}
          value={channelFilter}
          onChange={(e) => setChannelFilter(e.target.value as "ALL" | "SWIGGY" | "ZOMATO")}
        >
          <option value="ALL">All Channels</option>
          <option value="SWIGGY">Swiggy Only</option>
          <option value="ZOMATO">Zomato Only</option>
        </select>

        <input
          className="input"
          style={{ minWidth: 200, flex: 1 }}
          placeholder="Search Order ID, customer, phone, or item..."
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
        />
      </div>

      <div className="row" style={{ gap: 8, marginBottom: 14, flexWrap: "wrap", alignItems: "center" }}>
        {(
          [
            ["TODAY", "Today"],
            ["YESTERDAY", "Yesterday"],
            ["LAST_7", "Last 7 Days"],
            ["ALL", "All Dates"],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            className={`btn ${datePreset === key ? "primary" : "secondary"}`}
            onClick={() => applyDatePreset(key)}
          >
            {label}
          </button>
        ))}
        <input
          type="date"
          className="input"
          style={{ width: "auto" }}
          value={fromDate}
          onChange={(e) => {
            setDatePreset("CUSTOM");
            setFromDate(e.target.value);
          }}
        />
        <span className="muted">to</span>
        <input
          type="date"
          className="input"
          style={{ width: "auto" }}
          value={toDate}
          onChange={(e) => {
            setDatePreset("CUSTOM");
            setToDate(e.target.value);
          }}
        />
      </div>

      <div
        className="card"
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))",
          gap: 10,
          marginBottom: 14,
        }}
      >
        <div>
          <div className="muted" style={{ fontSize: 12 }}>Orders Shown</div>
          <strong style={{ fontSize: 18 }}>{summary.count}</strong>
        </div>
        <div>
          <div className="muted" style={{ fontSize: 12 }}>Swiggy Total</div>
          <strong style={{ fontSize: 18, color: "#c25900" }}>{fmt(summary.swiggyTotal)}</strong>
        </div>
        <div>
          <div className="muted" style={{ fontSize: 12 }}>Zomato Total</div>
          <strong style={{ fontSize: 18, color: "#b91c1c" }}>{fmt(summary.zomatoTotal)}</strong>
        </div>
        <div>
          <div className="muted" style={{ fontSize: 12 }}>Net Online Value</div>
          <strong style={{ fontSize: 18, color: "#0f766e" }}>{fmt(summary.totalValue)}</strong>
        </div>
        <div>
          <div className="muted" style={{ fontSize: 12 }}>Rejected</div>
          <strong style={{ fontSize: 18 }}>{summary.rejected}</strong>
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="card muted" style={{ textAlign: "center", padding: 32 }}>
          No {filterStatus.toLowerCase()} online orders yet.
        </div>
      ) : (
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(340px, 1fr))", gap: 14 }}>
          {filtered.map((order) => (
            <div
              key={order.id}
              className="card"
              style={{
                borderTop: `4px solid ${order.channel === "SWIGGY" ? "#fc8019" : "#e23744"}`,
                display: "flex",
                flexDirection: "column",
                gap: 10,
              }}
            >
              <div className="row between">
                <div>
                  <span
                    className="pill"
                    style={{
                      background: order.channel === "SWIGGY" ? "#fff3e6" : "#fdecef",
                      color: order.channel === "SWIGGY" ? "#c25900" : "#b91c1c",
                      fontWeight: 700,
                    }}
                  >
                    {order.channel}
                  </span>{" "}
                  <strong>#{order.externalOrderId}</strong>
                </div>
                <span className={`pill ${order.status === "RELAYED" ? "danger" : "ok"}`}>
                  {order.status}
                </span>
              </div>

              <div className="muted" style={{ fontSize: 12 }}>
                Received: {formatLocalDateTime(order.receivedAt)} • {order.customerName}
                {order.customerPhone ? ` (${order.customerPhone})` : ""}
              </div>

              <div style={{ borderTop: "1px solid #e5e7eb", borderBottom: "1px solid #e5e7eb", padding: "8px 0" }}>
                {order.items.map((it, idx) => (
                  <div key={idx} className="row between" style={{ fontSize: 14, marginBottom: 4 }}>
                    <span>
                      <strong>{it.quantity}×</strong> {it.name}
                      {it.modifiers && it.modifiers.length > 0 && (
                        <span className="muted" style={{ fontSize: 12 }}>
                          {" "}
                          ({it.modifiers.join(", ")})
                        </span>
                      )}
                    </span>
                    <span>{fmt(it.unitPrice * it.quantity)}</span>
                  </div>
                ))}
                {order.instructions && (
                  <div style={{ fontSize: 12, color: "#b45309", marginTop: 4 }}>
                    Note: {order.instructions}
                  </div>
                )}
              </div>

              <div className="row between" style={{ fontWeight: 700 }}>
                <span>Total (Prepaid u/s 9(5))</span>
                <span>{fmt(order.grandTotal)}</span>
              </div>

              {order.kotNumbers && order.kotNumbers.length > 0 && (
                <div className="muted" style={{ fontSize: 12 }}>
                  KOTs sent: #{order.kotNumbers.join(", #")}
                </div>
              )}

              {order.rejectionReason && (
                <div style={{ fontSize: 12, color: "#b91c1c" }}>
                  Rejected: {order.rejectionReason}
                </div>
              )}

              <div className="row" style={{ gap: 8, marginTop: "auto", flexWrap: "wrap" }}>
                {order.status === "RELAYED" && (
                  <>
                    <button type="button" className="btn primary" onClick={() => handleAccept(order)}>
                      Accept & Print KOT/Slip
                    </button>
                    <button type="button" className="btn danger" onClick={() => handleReject(order)}>
                      Reject
                    </button>
                  </>
                )}
                {order.status === "CONFIRMED" && (
                  <>
                    <button type="button" className="btn primary" onClick={() => handleMarkReady(order)}>
                      Mark Food Ready
                    </button>
                    <button
                      type="button"
                      className="btn secondary"
                      onClick={() =>
                        onPrintSlip(
                          `${order.channel} #${order.externalOrderId} — Parcel Bag Slip`,
                          [parcelSlipPage(order, order.kotNumbers)],
                        )
                      }
                    >
                      Reprint Parcel Slip
                    </button>
                  </>
                )}
                {order.status === "READY" && (
                  <>
                    <button
                      type="button"
                      className="btn primary"
                      onClick={() => handleMarkDelivered(order)}
                    >
                      Handed to Rider
                    </button>
                    <button
                      type="button"
                      className="btn secondary"
                      onClick={() =>
                        onPrintSlip(
                          `${order.channel} #${order.externalOrderId} — Parcel Bag Slip`,
                          [parcelSlipPage(order, order.kotNumbers)],
                        )
                      }
                    >
                      Reprint Parcel Slip
                    </button>
                  </>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
