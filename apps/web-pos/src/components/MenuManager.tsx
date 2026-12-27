import React, { useMemo, useState } from "react";
import { formatCurrency } from "@yam/domain-core";
import { tableLabel } from "../billing";
import {
  isUrbanPiperConfigured,
  type CategoryConfig,
  type MenuItemConfig,
  type RestaurantWorkspace,
} from "../types";

interface MenuManagerProps {
  workspace: RestaurantWorkspace;
  onUpdate: (updater: (prev: RestaurantWorkspace) => RestaurantWorkspace) => void;
}

const EMPTY_ITEM: MenuItemConfig = {
  sku: "",
  shortCode: "",
  name: "",
  categoryId: "",
  dietaryTag: "VEG",
  kitchenStation: "MAIN",
  taxGroupId: "",
  isMrp: false,
  prices: { DEFAULT: 0, AC: 0, SWIGGY: 0, ZOMATO: 0 },
};

export function MenuManager({ workspace, onUpdate }: MenuManagerProps) {
  const taxGroupEntries = Object.values(workspace.restaurant.taxProfile.taxGroups).filter(
    (g) => g.id !== "MRP_EXEMPT",
  );
  // Start from the price type used last, so it is not picked again for every item
  const lastTaxGroupId =
    [...workspace.menuItems].reverse().find((m) => taxGroupEntries.some((g) => g.id === m.taxGroupId))
      ?.taxGroupId ??
    taxGroupEntries[0]?.id ??
    "";
  const showOnlinePrices = isUrbanPiperConfigured(workspace.restaurant);

  const [newCatName, setNewCatName] = useState("");
  const [editingSku, setEditingSku] = useState<string | null>(null);
  const [form, setForm] = useState<MenuItemConfig>({
    ...EMPTY_ITEM,
    categoryId: workspace.categories[0]?.id ?? "",
    taxGroupId: lastTaxGroupId,
  });
  const [error, setError] = useState<string | null>(null);

  // Search & Filter state (contains-like rule)
  const [searchQuery, setSearchQuery] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("ALL");
  const [dietaryFilter, setDietaryFilter] = useState("ALL");
  const [stationFilter, setStationFilter] = useState("ALL");
  const [mrpFilter, setMrpFilter] = useState<"ALL" | "MRP" | "TAXABLE">("ALL");

  const fmt = (n: number) => formatCurrency(n, workspace.restaurant.taxProfile.currency);

  const stationOptions = useMemo(() => {
    const map = new Map<string, string>();
    for (const s of workspace.stations) {
      map.set(s.code, `${s.name} (${s.code})${s.sendToKds ? "" : " — Manual Slip"}`);
    }
    for (const m of workspace.menuItems) {
      const code = (m.kitchenStation || "MAIN").toUpperCase();
      if (!map.has(code)) map.set(code, code);
    }
    return Array.from(map.entries()).map(([code, label]) => ({ code, label }));
  }, [workspace.stations, workspace.menuItems]);

  const filteredMenuItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return workspace.menuItems.filter((m) => {
      if (categoryFilter !== "ALL" && m.categoryId !== categoryFilter) return false;
      if (dietaryFilter !== "ALL" && m.dietaryTag !== dietaryFilter) return false;
      if (stationFilter !== "ALL" && (m.kitchenStation || "MAIN").toUpperCase() !== stationFilter) {
        return false;
      }
      if (mrpFilter === "MRP" && !m.isMrp) return false;
      if (mrpFilter === "TAXABLE" && m.isMrp) return false;
      if (!q) return true;
      const catName =
        workspace.categories.find((c) => c.id === m.categoryId)?.name.toLowerCase() ?? "";
      return (
        m.name.toLowerCase().includes(q) ||
        m.shortCode.toLowerCase().includes(q) ||
        m.sku.toLowerCase().includes(q) ||
        (m.kitchenStation || "").toLowerCase().includes(q) ||
        catName.includes(q)
      );
    });
  }, [
    workspace.menuItems,
    workspace.categories,
    searchQuery,
    categoryFilter,
    dietaryFilter,
    stationFilter,
    mrpFilter,
  ]);

  const hasActiveFilters =
    Boolean(searchQuery.trim()) ||
    categoryFilter !== "ALL" ||
    dietaryFilter !== "ALL" ||
    stationFilter !== "ALL" ||
    mrpFilter !== "ALL";

  function addCategory(e: React.FormEvent) {
    e.preventDefault();
    const name = newCatName.trim();
    if (!name) return;
    const id = name.toLowerCase().replace(/[^a-z0-9]+/g, "-") + "-" + Date.now().toString().slice(-3);
    const cat: CategoryConfig = { id, name, sortOrder: workspace.categories.length + 1 };
    onUpdate((prev) => ({ ...prev, categories: [...prev.categories, cat] }));
    if (!form.categoryId) setForm((f) => ({ ...f, categoryId: id }));
    setNewCatName("");
  }

  function deleteCategory(catId: string) {
    const cat = workspace.categories.find((c) => c.id === catId);
    const inUse = workspace.menuItems.some((m) => m.categoryId === catId);
    if (inUse) {
      alert("Remove or reassign menu items in this category before deleting it.");
      return;
    }
    if (!window.confirm(`Delete category "${cat?.name ?? catId}"?`)) return;
    onUpdate((prev) => ({
      ...prev,
      categories: prev.categories.filter((c) => c.id !== catId),
    }));
  }

  function startEdit(item: MenuItemConfig) {
    setEditingSku(item.sku);
    // Prices equal to the default go back to 0 ("same as default") so they follow a price change
    const { DEFAULT, AC, SWIGGY, ZOMATO } = item.prices;
    const own = (price: number) => (price === DEFAULT ? 0 : price);
    setForm({
      ...item,
      isMrp: Boolean(item.isMrp),
      taxGroupId: taxGroupEntries.some((g) => g.id === item.taxGroupId) ? item.taxGroupId : lastTaxGroupId,
      prices: { DEFAULT, AC: own(AC), SWIGGY: own(SWIGGY), ZOMATO: own(ZOMATO) },
    });
    setError(null);
  }

  function resetForm() {
    setEditingSku(null);
    setForm({
      ...EMPTY_ITEM,
      categoryId: workspace.categories[0]?.id ?? "",
      taxGroupId: form.taxGroupId || lastTaxGroupId,
    });
    setError(null);
  }

  function saveItem(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (!form.name.trim()) return setError("Item name is required.");
    if (!form.categoryId) return setError("Create and select a category first.");

    const sku = (
      editingSku ??
      (form.sku.trim() ||
        form.name.trim().toUpperCase().replace(/[^A-Z0-9]+/g, "-").slice(0, 14) +
          "-" +
          Date.now().toString().slice(-3))
    ).toUpperCase();

    const defaultPrice = Number(form.prices.DEFAULT) || 0;
    const itemToSave: MenuItemConfig = {
      ...form,
      sku,
      name: form.name.trim(),
      shortCode: form.shortCode.trim(),
      kitchenStation: form.kitchenStation.trim().toUpperCase() || "MAIN",
      taxGroupId: form.isMrp ? "MRP_EXEMPT" : form.taxGroupId || taxGroupEntries[0]?.id || "",
      isMrp: Boolean(form.isMrp),
      prices: {
        DEFAULT: defaultPrice,
        AC: Number(form.prices.AC) || defaultPrice,
        SWIGGY: Number(form.prices.SWIGGY) || defaultPrice,
        ZOMATO: Number(form.prices.ZOMATO) || defaultPrice,
      },
    };

    onUpdate((prev) => {
      const exists = prev.menuItems.some((m) => m.sku === sku);
      return {
        ...prev,
        menuItems: exists
          ? prev.menuItems.map((m) => (m.sku === sku ? itemToSave : m))
          : [...prev.menuItems, itemToSave],
      };
    });
    resetForm();
  }

  function deleteItem(item: MenuItemConfig) {
    // Safe check: block deletion if item is currently on an active running table
    const activeTablesWithItem = Object.values(workspace.tableOrders)
      .filter((order) => order.items.some((i) => i.sku === item.sku))
      .map((order) => tableLabel(order) ?? order.channel);

    if (activeTablesWithItem.length > 0) {
      alert(
        `Cannot delete "${item.name}" right now because it is currently on active table(s): ${activeTablesWithItem.join(", ")}. Settle or clear those table(s) first.`,
      );
      return;
    }

    const typed = window.prompt(
      `Confirm deletion of menu item "${item.name}" (${fmt(item.prices.DEFAULT)}).\nType DELETE to permanently remove this item:`,
    );
    if (typed?.trim().toUpperCase() !== "DELETE") return;

    onUpdate((prev) => ({
      ...prev,
      menuItems: prev.menuItems.filter((m) => m.sku !== item.sku),
    }));
    if (editingSku === item.sku) resetForm();
  }

  return (
    <div className="page-wrap" style={{ display: "grid", gap: 16 }}>
      {/* Categories */}
      <div className="panel">
        <h3 style={{ margin: "0 0 10px" }}>1. Menu Categories</h3>
        <form onSubmit={addCategory} style={{ display: "flex", gap: 8, maxWidth: 420 }}>
          <input
            className="input"
            placeholder="Add category (e.g. Starters, Beverages, Shawarma)"
            value={newCatName}
            onChange={(e) => setNewCatName(e.target.value)}
          />
          <button type="submit" className="btn btn-primary">
            Add
          </button>
        </form>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 12 }}>
          {workspace.categories.length === 0 ? (
            <span style={{ color: "var(--muted)", fontSize: 13 }}>No categories yet. Add your first category above.</span>
          ) : (
            workspace.categories.map((c) => (
              <span
                key={c.id}
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 8,
                  padding: "5px 10px",
                  borderRadius: 8,
                  border: "1px solid var(--border)",
                  background: "var(--surface-subtle)",
                  fontSize: 13,
                }}
              >
                <strong>{c.name}</strong>
                <button
                  type="button"
                  className="btn btn-sm btn-danger-outline"
                  style={{ padding: "1px 6px" }}
                  onClick={() => deleteCategory(c.id)}
                >
                  ×
                </button>
              </span>
            ))
          )}
        </div>
      </div>

      {/* Add / Edit Menu Item */}
      <div className="panel">
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 10 }}>
          <h3 style={{ margin: 0 }}>{editingSku ? `Edit Menu Item (${editingSku})` : "2. Add Menu Item"}</h3>
          {editingSku && (
            <button type="button" className="btn btn-sm" onClick={resetForm}>
              Cancel Edit
            </button>
          )}
        </div>

        {error && <div className="alert-error">{error}</div>}

        <form onSubmit={saveItem} style={{ display: "grid", gap: 12 }}>
          <div className="form-grid">
            <div className="field">
              <label>Item Name *</label>
              <input
                className="input"
                placeholder="e.g. Paneer Tikka / Water Bottle 1L"
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
              />
            </div>
            <div className="field">
              <label>Shortcode (for fast billing)</label>
              <input
                className="input"
                placeholder="e.g. 101"
                value={form.shortCode}
                onChange={(e) => setForm({ ...form, shortCode: e.target.value })}
              />
            </div>
            <div className="field">
              <label>Category *</label>
              <select
                className="select"
                value={form.categoryId}
                onChange={(e) => setForm({ ...form, categoryId: e.target.value })}
              >
                <option value="">-- Select Category --</option>
                {workspace.categories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="field">
              <label>Dietary Tag</label>
              <select
                className="select"
                value={form.dietaryTag}
                onChange={(e) =>
                  setForm({ ...form, dietaryTag: e.target.value as MenuItemConfig["dietaryTag"] })
                }
              >
                <option value="VEG">VEG</option>
                <option value="NON_VEG">NON-VEG</option>
                <option value="EGG">EGG</option>
                <option value="VEGAN">VEGAN</option>
                <option value="JAIN">JAIN</option>
              </select>
            </div>
            <div className="field">
              <label>Kitchen Station / Counter (add more in Settings)</label>
              <select
                className="select"
                value={form.kitchenStation}
                onChange={(e) => setForm({ ...form, kitchenStation: e.target.value })}
              >
                {stationOptions.map((st) => (
                  <option key={st.code} value={st.code}>
                    {st.label}
                  </option>
                ))}
              </select>
            </div>
            <div className="field">
              <label>Price Type</label>
              <select
                className="select"
                value={form.taxGroupId}
                disabled={Boolean(form.isMrp)}
                onChange={(e) => setForm({ ...form, taxGroupId: e.target.value })}
              >
                {form.isMrp && <option value={form.taxGroupId}>MRP (no GST)</option>}
                {!form.isMrp && taxGroupEntries.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div
            style={{
              padding: "10px 12px",
              borderRadius: 8,
              background: form.isMrp ? "var(--primary-soft)" : "var(--surface-subtle)",
              border: `1px solid ${form.isMrp ? "#99f6e4" : "var(--border)"}`,
            }}
          >
            <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13, cursor: "pointer", fontWeight: 600 }}>
              <input
                type="checkbox"
                checked={Boolean(form.isMrp)}
                onChange={(e) => setForm({ ...form, isMrp: e.target.checked })}
              />
              <span>MRP Item — No Additional GST (e.g. Packaged Water Bottle ₹20, Cold Drinks)</span>
            </label>
            {form.isMrp && (
              <div style={{ fontSize: 11, color: "var(--primary)", marginTop: 4, marginLeft: 24 }}>
                This item will be billed at its exact MRP with ₹0.00 extra GST.
              </div>
            )}
          </div>

          <div className="form-grid">
            <div className="field">
              <label>{form.isMrp ? "MRP Price *" : "Default / Non-AC Price *"}</label>
              <input
                className="input"
                type="number"
                min={0}
                step="0.01"
                value={form.prices.DEFAULT}
                onChange={(e) =>
                  setForm({ ...form, prices: { ...form.prices, DEFAULT: Number(e.target.value) } })
                }
              />
            </div>
            <div className="field">
              <label>AC Room Price (0 = same as Default)</label>
              <input
                className="input"
                type="number"
                min={0}
                step="0.01"
                value={form.prices.AC}
                onChange={(e) =>
                  setForm({ ...form, prices: { ...form.prices, AC: Number(e.target.value) } })
                }
              />
            </div>
            {showOnlinePrices && (
              <>
                <div className="field">
                  <label>Swiggy Price (0 = same as Default)</label>
                  <input
                    className="input"
                    type="number"
                    min={0}
                    step="0.01"
                    value={form.prices.SWIGGY}
                    onChange={(e) =>
                      setForm({ ...form, prices: { ...form.prices, SWIGGY: Number(e.target.value) } })
                    }
                  />
                </div>
                <div className="field">
                  <label>Zomato Price (0 = same as Default)</label>
                  <input
                    className="input"
                    type="number"
                    min={0}
                    step="0.01"
                    value={form.prices.ZOMATO}
                    onChange={(e) =>
                      setForm({ ...form, prices: { ...form.prices, ZOMATO: Number(e.target.value) } })
                    }
                  />
                </div>
              </>
            )}
          </div>

          <div>
            <button type="submit" className="btn btn-primary">
              {editingSku ? "Update Menu Item" : "Add Menu Item"}
            </button>
          </div>
        </form>
      </div>

      {/* Menu List with Contains Search & Filters */}
      <div className="panel" style={{ display: "grid", gap: 12 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
          <h3 style={{ margin: 0 }}>
            Menu Items ({filteredMenuItems.length}
            {hasActiveFilters ? ` of ${workspace.menuItems.length}` : ""})
          </h3>
          {hasActiveFilters && (
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => {
                setSearchQuery("");
                setCategoryFilter("ALL");
                setDietaryFilter("ALL");
                setStationFilter("ALL");
                setMrpFilter("ALL");
              }}
            >
              Clear Filters
            </button>
          )}
        </div>

        <div className="form-grid" style={{ alignItems: "end" }}>
          <div className="field">
            <label>Search (contains name, code, SKU, station)</label>
            <input
              className="input"
              placeholder="Type to search menu items..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
            />
          </div>
          <div className="field">
            <label>Category</label>
            <select
              className="select"
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value)}
            >
              <option value="ALL">All Categories</option>
              {workspace.categories.map((c) => (
                <option key={c.id} value={c.id}>{c.name}</option>
              ))}
            </select>
          </div>
          <div className="field">
            <label>Dietary</label>
            <select
              className="select"
              value={dietaryFilter}
              onChange={(e) => setDietaryFilter(e.target.value)}
            >
              <option value="ALL">All</option>
              <option value="VEG">VEG</option>
              <option value="NON_VEG">NON-VEG</option>
              <option value="EGG">EGG</option>
              <option value="VEGAN">VEGAN</option>
              <option value="JAIN">JAIN</option>
            </select>
          </div>
          <div className="field">
            <label>Counter / Station</label>
            <select
              className="select"
              value={stationFilter}
              onChange={(e) => setStationFilter(e.target.value)}
            >
              <option value="ALL">All Stations</option>
              {stationOptions.map((st) => (
                <option key={st.code} value={st.code}>{st.code}</option>
              ))}
            </select>
          </div>
          <div className="field">
            <label>GST / MRP Type</label>
            <select
              className="select"
              value={mrpFilter}
              onChange={(e) => setMrpFilter(e.target.value as "ALL" | "MRP" | "TAXABLE")}
            >
              <option value="ALL">All Items</option>
              <option value="MRP">MRP Only (No Extra GST)</option>
              <option value="TAXABLE">Regular Taxable</option>
            </select>
          </div>
        </div>

        {filteredMenuItems.length === 0 ? (
          <p style={{ color: "var(--muted)", margin: 0 }}>
            {workspace.menuItems.length === 0
              ? "No menu items configured yet."
              : "No menu items match your search & filter criteria."}
          </p>
        ) : (
          <table>
            <thead>
              <tr>
                <th>Code</th>
                <th>Name</th>
                <th>Category</th>
                <th>Counter / Station</th>
                <th>Tax / MRP</th>
                <th>Default</th>
                <th>AC</th>
                {showOnlinePrices && <th>Swiggy</th>}
                {showOnlinePrices && <th>Zomato</th>}
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {filteredMenuItems.map((m) => (
                <tr key={m.sku}>
                  <td>{m.shortCode || "—"}</td>
                  <td>
                    <strong>{m.name}</strong>{" "}
                    <span className={`badge ${m.dietaryTag === "NON_VEG" ? "badge-nonveg" : "badge-veg"}`}>
                      {m.dietaryTag}
                    </span>
                    {m.isMrp && (
                      <>
                        {" "}
                        <span className="badge badge-role">MRP (0% Extra GST)</span>
                      </>
                    )}
                  </td>
                  <td>{workspace.categories.find((c) => c.id === m.categoryId)?.name ?? m.categoryId}</td>
                  <td>{m.kitchenStation}</td>
                  <td>
                    {m.isMrp
                      ? "MRP (No Extra GST)"
                      : workspace.restaurant.taxProfile.taxGroups[m.taxGroupId]?.name ?? m.taxGroupId}
                  </td>
                  <td>{fmt(m.prices.DEFAULT)}</td>
                  <td>{fmt(m.prices.AC)}</td>
                  {showOnlinePrices && <td>{fmt(m.prices.SWIGGY)}</td>}
                  {showOnlinePrices && <td>{fmt(m.prices.ZOMATO)}</td>}
                  <td style={{ display: "flex", gap: 6 }}>
                    <button className="btn btn-sm" onClick={() => startEdit(m)}>
                      Edit
                    </button>
                    <button className="btn btn-sm btn-danger-outline" onClick={() => deleteItem(m)}>
                      Delete
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
