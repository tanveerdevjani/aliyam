import React, { useState } from "react";
import type { KdsTicket, RestaurantWorkspace } from "../types";

interface KdsViewProps {
  workspace: RestaurantWorkspace;
  onUpdate: (updater: (prev: RestaurantWorkspace) => RestaurantWorkspace) => void;
}

export function KdsView({ workspace, onUpdate }: KdsViewProps) {
  const [stationFilter, setStationFilter] = useState<string>("ALL");

  const stations = Array.from(
    new Set(workspace.kdsTickets.map((t) => t.station)),
  );
  const activeTickets = workspace.kdsTickets.filter(
    (t) => t.status !== "BUMPED" && (stationFilter === "ALL" || t.station === stationFilter),
  );
  const bumpedTickets = workspace.kdsTickets.filter((t) => t.status === "BUMPED");

  function setStatus(ticketId: string, status: KdsTicket["status"]) {
    onUpdate((prev) => ({
      ...prev,
      kdsTickets: prev.kdsTickets.map((t) => (t.id === ticketId ? { ...t, status } : t)),
    }));
  }

  function toggleItemDone(ticketId: string, itemId: string) {
    onUpdate((prev) => ({
      ...prev,
      kdsTickets: prev.kdsTickets.map((t) =>
        t.id === ticketId
          ? {
              ...t,
              items: t.items.map((i) => (i.id === itemId ? { ...i, done: !i.done } : i)),
            }
          : t,
      ),
    }));
  }

  function recallLastBumped() {
    const last = bumpedTickets[0];
    if (!last) return;
    setStatus(last.id, "READY");
  }

  function elapsedMinutes(iso: string): number {
    return Math.max(0, Math.floor((Date.now() - Date.parse(iso)) / 60000));
  }

  return (
    <main className="page-wrap" style={{ display: "grid", gap: 16 }}>
      <div className="panel" style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 10 }}>
        <div>
          <h3 style={{ margin: 0 }}>Kitchen Display System — {workspace.restaurant.name}</h3>
          <div style={{ fontSize: 12, color: "var(--muted)" }}>
            Strictly scoped to <strong>{workspace.restaurant.name}</strong> (<code>/pos/{workspace.restaurant.slug}</code>). Orders from other outlets never appear here.
          </div>
        </div>
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
          <button
            className={`btn btn-sm ${stationFilter === "ALL" ? "btn-active" : ""}`}
            onClick={() => setStationFilter("ALL")}
          >
            All Stations ({workspace.kdsTickets.filter((t) => t.status !== "BUMPED").length})
          </button>
          {stations.map((st) => (
            <button
              key={st}
              className={`btn btn-sm ${stationFilter === st ? "btn-active" : ""}`}
              onClick={() => setStationFilter(st)}
            >
              {st}
            </button>
          ))}
          {bumpedTickets.length > 0 && (
            <button className="btn btn-sm" onClick={recallLastBumped}>
              Recall Last Bumped
            </button>
          )}
        </div>
      </div>

      {activeTickets.length === 0 ? (
        <div className="panel" style={{ textAlign: "center", padding: 32, color: "var(--muted)" }}>
          No active kitchen orders. When a cashier or captain clicks <strong>Send KOT</strong> in Billing POS, tickets appear here immediately.
        </div>
      ) : (
        <div className="form-grid" style={{ gridTemplateColumns: "repeat(auto-fill, minmax(270px, 1fr))" }}>
          {activeTickets.map((ticket) => {
            const mins = elapsedMinutes(ticket.createdAt);
            const headerColor =
              ticket.status === "READY"
                ? "#dcfce7"
                : ticket.status === "PREPARING"
                  ? "#fef3c7"
                  : mins >= 15
                    ? "#fee2e2"
                    : "#e0f2fe";
            return (
              <div key={ticket.id} className="panel" style={{ padding: 0, overflow: "hidden", display: "flex", flexDirection: "column" }}>
                <div
                  style={{
                    background: headerColor,
                    padding: "10px 14px",
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    borderBottom: "1px solid var(--border)",
                  }}
                >
                  <div>
                    <strong>KOT #{ticket.kotNumber}</strong> • {ticket.station}
                    <div style={{ fontSize: 11 }}>
                      {ticket.orderType}
                      {ticket.tableCode ? ` • Table ${ticket.tableCode}` : ""}
                      {ticket.externalOrderId ? ` • #${ticket.externalOrderId}` : ""}
                    </div>
                  </div>
                  <div style={{ textAlign: "right" }}>
                    <span className="badge badge-role">{ticket.status}</span>
                    <div style={{ fontSize: 11, marginTop: 2 }}>{mins}m ago</div>
                  </div>
                </div>

                <div style={{ padding: 12, flex: 1, display: "grid", gap: 6 }}>
                  {ticket.items.map((item) => (
                    <label
                      key={item.id}
                      style={{
                        display: "flex",
                        alignItems: "center",
                        gap: 8,
                        cursor: "pointer",
                        textDecoration: item.done ? "line-through" : "none",
                        color: item.done ? "var(--muted)" : "var(--text)",
                        fontSize: 14,
                      }}
                    >
                      <input
                        type="checkbox"
                        checked={item.done}
                        onChange={() => toggleItemDone(ticket.id, item.id)}
                      />
                      <strong>{item.qty}×</strong> {item.name}
                    </label>
                  ))}
                </div>

                <div style={{ padding: 10, borderTop: "1px solid var(--border)", display: "flex", gap: 6 }}>
                  {ticket.status === "NEW" && (
                    <button
                      className="btn btn-sm btn-primary"
                      style={{ flex: 1 }}
                      onClick={() => setStatus(ticket.id, "PREPARING")}
                    >
                      Start Preparing
                    </button>
                  )}
                  {ticket.status === "PREPARING" && (
                    <button
                      className="btn btn-sm btn-success"
                      style={{ flex: 1 }}
                      onClick={() => setStatus(ticket.id, "READY")}
                    >
                      Mark Ready
                    </button>
                  )}
                  {ticket.status === "READY" && (
                    <button
                      className="btn btn-sm"
                      style={{ flex: 1 }}
                      onClick={() => setStatus(ticket.id, "BUMPED")}
                    >
                      Served / Bump
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </main>
  );
}
