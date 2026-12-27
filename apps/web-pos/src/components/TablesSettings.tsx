import React, { useState } from "react";
import { tableKey, type AreaConfig, type RestaurantWorkspace } from "../types";

interface TablesSettingsProps {
  workspace: RestaurantWorkspace;
  onUpdate: (updater: (prev: RestaurantWorkspace) => RestaurantWorkspace) => void;
}

export function TablesSettings({ workspace, onUpdate }: TablesSettingsProps) {
  const [areaName, setAreaName] = useState("");
  const [priceList, setPriceList] = useState<"DEFAULT" | "AC">("DEFAULT");
  const [areaId, setAreaId] = useState("");
  const [code, setCode] = useState("");
  const [seats, setSeats] = useState(4);

  const selectedArea = workspace.areas.find((a) => a.id === areaId) ?? workspace.areas[0];

  function addArea(e: React.FormEvent) {
    e.preventDefault();
    const name = areaName.trim();
    if (!name) return;
    if (workspace.areas.some((a) => a.name.toLowerCase() === name.toLowerCase())) {
      alert(`Area "${name}" already exists.`);
      return;
    }
    const id = `area-${Date.now()}`;
    onUpdate((prev) => ({
      ...prev,
      areas: [...prev.areas, { id, name, priceListCode: priceList, tables: [] }],
    }));
    setAreaId(id);
    setAreaName("");
  }

  function addTable(e: React.FormEvent) {
    e.preventDefault();
    const newCode = code.trim().toUpperCase();
    if (!selectedArea || !newCode) return;
    // The same code is fine in another area, but not twice in one area
    if (selectedArea.tables.some((t) => t.code === newCode)) {
      alert(`${selectedArea.name} already has a table ${newCode}.`);
      return;
    }
    onUpdate((prev) => ({
      ...prev,
      areas: prev.areas.map((a) =>
        a.id === selectedArea.id
          ? { ...a, tables: [...a.tables, { code: newCode, capacity: Math.max(1, Number(seats) || 4) }] }
          : a,
      ),
    }));
    setCode("");
  }

  function removeTable(area: AreaConfig, tableCode: string) {
    if (!window.confirm(`Remove table ${tableCode} from ${area.name}?`)) return;
    onUpdate((prev) => ({
      ...prev,
      areas: prev.areas.map((a) =>
        a.id === area.id ? { ...a, tables: a.tables.filter((t) => t.code !== tableCode) } : a,
      ),
    }));
  }

  function removeArea(area: AreaConfig) {
    if (!window.confirm(`Remove the empty area ${area.name}?`)) return;
    onUpdate((prev) => ({ ...prev, areas: prev.areas.filter((a) => a.id !== area.id) }));
  }

  return (
    <div className="panel" style={{ display: "grid", gap: 12 }}>
      <h3 style={{ margin: 0 }}>Tables &amp; Areas</h3>
      <p style={{ margin: 0, fontSize: 12, color: "var(--muted)" }}>
        Swiggy, Zomato, Takeaway and Delivery are always on the billing screen. Add your dining areas and tables
        here. Two areas can use the same table names.
      </p>

      <form onSubmit={addArea} style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        <input
          className="input"
          style={{ maxWidth: 240 }}
          placeholder="Area name (e.g. Family Section)"
          value={areaName}
          onChange={(e) => setAreaName(e.target.value)}
        />
        <select
          className="select"
          style={{ width: "auto" }}
          value={priceList}
          onChange={(e) => setPriceList(e.target.value as "DEFAULT" | "AC")}
        >
          <option value="DEFAULT">Default prices</option>
          <option value="AC">AC prices</option>
        </select>
        <button type="submit" className="btn btn-primary">
          Add Area
        </button>
      </form>

      {selectedArea && (
        <form onSubmit={addTable} style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <select
            className="select"
            style={{ width: "auto" }}
            value={selectedArea.id}
            onChange={(e) => setAreaId(e.target.value)}
          >
            {workspace.areas.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </select>
          <input
            className="input"
            style={{ maxWidth: 140 }}
            placeholder="Table (e.g. T1)"
            value={code}
            onChange={(e) => setCode(e.target.value)}
          />
          <input
            className="input"
            type="number"
            min={1}
            aria-label="Seats"
            style={{ maxWidth: 90 }}
            value={seats}
            onChange={(e) => setSeats(Number(e.target.value))}
          />
          <button type="submit" className="btn btn-primary">
            Add Table
          </button>
        </form>
      )}

      {workspace.areas.map((area) => (
        <div key={area.id} style={{ borderTop: "1px solid var(--border)", paddingTop: 10 }}>
          <strong>{area.name}</strong>{" "}
          <span style={{ fontSize: 12, color: "var(--muted)" }}>
            ({area.priceListCode === "AC" ? "AC prices" : "default prices"})
          </span>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 8 }}>
            {area.tables.length === 0 && (
              <button type="button" className="btn btn-sm btn-danger-outline" onClick={() => removeArea(area)}>
                Remove empty area
              </button>
            )}
            {area.tables.map((t) => {
              const inUse = Boolean(workspace.tableOrders[tableKey(area.id, t.code)]);
              return (
                <span key={t.code} className="btn btn-sm" style={{ cursor: "default" }}>
                  {t.code} • {t.capacity} seats{" "}
                  <button
                    type="button"
                    className="btn btn-sm btn-danger-outline"
                    style={{ padding: "1px 6px", marginLeft: 4 }}
                    disabled={inUse}
                    title={inUse ? "Table is in use" : `Remove ${t.code}`}
                    onClick={() => removeTable(area, t.code)}
                  >
                    ×
                  </button>
                </span>
              );
            })}
          </div>
        </div>
      ))}
    </div>
  );
}
