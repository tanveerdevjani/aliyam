import React, { useMemo, useState } from "react";
import {
  EXPENSE_CATEGORY_LABELS,
  formatCurrency,
  generateExpenseReport,
  getBusinessDayWindow,
  getExpenseCategoryLabel,
  isWithinDateTimeRange,
  type CustomExpenseCategory,
  type DailyExpense,
  type DefaultExpenseCategory,
  type ExpenseCategory,
  type ExpensePaymentMode,
  type ExpenseVendor,
} from "@yam/domain-core";
import type { RestaurantWorkspace, UserAccount } from "../types";

interface ExpensesViewProps {
  workspace: RestaurantWorkspace;
  clientOutlets: RestaurantWorkspace[];
  currentUser: UserAccount;
  onUpdate: (updater: (prev: RestaurantWorkspace) => RestaurantWorkspace) => void;
}

const DEFAULT_CATEGORIES = Object.keys(EXPENSE_CATEGORY_LABELS) as DefaultExpenseCategory[];

function toLocalDateTimeInput(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function ExpensesView({
  workspace,
  clientOutlets,
  currentUser,
  onUpdate,
}: ExpensesViewProps) {
  const cutoffHour = workspace.restaurant.businessDayCutoffHour ?? 5;
  const initialWindow = getBusinessDayWindow(new Date(), cutoffHour);
  const fmt = (n: number) => formatCurrency(n, workspace.restaurant.taxProfile.currency);

  const activeUpiAccounts = useMemo(
    () => workspace.upiAccounts.filter((u) => u.active),
    [workspace.upiAccounts],
  );

  const customCategories = workspace.customExpenseCategories ?? [];
  const vendors = workspace.vendors ?? [];

  const allCategoryOptions: Array<{ id: string; name: string; isCustom: boolean }> = useMemo(() => {
    const builtIn = DEFAULT_CATEGORIES.map((id) => ({
      id,
      name: EXPENSE_CATEGORY_LABELS[id],
      isCustom: false,
    }));
    const custom = customCategories.map((c) => ({
      id: c.id,
      name: c.name,
      isCustom: true,
    }));
    return [...builtIn, ...custom];
  }, [customCategories]);

  // Add Expense form state
  const [category, setCategory] = useState<ExpenseCategory>("CHICKEN");
  const [amount, setAmount] = useState<string>("");
  const [paymentMode, setPaymentMode] = useState<ExpensePaymentMode>("CASH");
  const [upiAccountId, setUpiAccountId] = useState<string>(activeUpiAccounts[0]?.id ?? "");
  const [selectedVendorId, setSelectedVendorId] = useState<string>("");
  const [customVendorName, setCustomVendorName] = useState<string>("");
  const [description, setDescription] = useState<string>("");
  const [expenseDateTime, setExpenseDateTime] = useState<string>(() => toLocalDateTimeInput(new Date()));
  const [formError, setFormError] = useState<string | null>(null);

  // Add Custom Category & Vendor management state
  const [showManagePanel, setShowManagePanel] = useState<boolean>(false);
  const [newCategoryName, setNewCategoryName] = useState<string>("");
  const [newVendorName, setNewVendorName] = useState<string>("");
  const [newVendorPhone, setNewVendorPhone] = useState<string>("");
  const [newVendorDefaultCat, setNewVendorDefaultCat] = useState<string>("");

  // Report filter state
  const [fromDate, setFromDate] = useState(initialWindow.fromDate);
  const [fromTime, setFromTime] = useState(initialWindow.fromTime);
  const [toDate, setToDate] = useState(initialWindow.toDate);
  const [toTime, setToTime] = useState(initialWindow.toTime);
  const [categoryFilter, setCategoryFilter] = useState<string>("ALL");
  const [vendorFilter, setVendorFilter] = useState<string>("ALL");
  const [outletScope, setOutletScope] = useState<string>(workspace.restaurant.slug);

  const canViewAllOutlets =
    (currentUser.role === "OWNER" || currentUser.role === "SUPER_ADMIN") && clientOutlets.length > 1;
  const canDelete =
    currentUser.role === "SUPER_ADMIN" ||
    currentUser.role === "OWNER" ||
    currentUser.role === "MANAGER";

  const scopedOutlets = useMemo(() => {
    if (outletScope === "ALL_CLIENT_OUTLETS" && canViewAllOutlets) return clientOutlets;
    const found = clientOutlets.find((o) => o.restaurant.slug === outletScope);
    return found ? [found] : [workspace];
  }, [outletScope, canViewAllOutlets, clientOutlets, workspace]);

  const scopedCustomCategories = useMemo(
    () => scopedOutlets.flatMap((o) => o.customExpenseCategories ?? []),
    [scopedOutlets],
  );

  const filteredExpenses = useMemo(() => {
    const all = scopedOutlets.flatMap((o) =>
      o.expenses.map((e) => ({ ...e, _outletName: o.restaurant.name, _outletSlug: o.restaurant.slug })),
    );
    return all
      .filter((e) => {
        if (categoryFilter !== "ALL" && e.category !== categoryFilter) return false;
        if (vendorFilter !== "ALL") {
          const vName = (e.vendorOrStaffName ?? "").trim().toLowerCase();
          if (vName !== vendorFilter.toLowerCase()) return false;
        }
        return isWithinDateTimeRange(e.expenseAt, fromDate, fromTime, toDate, toTime);
      })
      .sort((a, b) => b.expenseAt.localeCompare(a.expenseAt));
  }, [scopedOutlets, categoryFilter, vendorFilter, fromDate, fromTime, toDate, toTime]);

  const expenseReport = useMemo(() => generateExpenseReport(filteredExpenses), [filteredExpenses]);

  // Distinct vendor names present in saved vendors or past expenses for filter dropdown
  const allVendorFilterOptions = useMemo(() => {
    const set = new Set<string>();
    for (const v of vendors) set.add(v.name);
    for (const o of scopedOutlets) {
      for (const e of o.expenses) {
        if (e.vendorOrStaffName?.trim()) set.add(e.vendorOrStaffName.trim());
      }
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [vendors, scopedOutlets]);

  function handleSelectVendor(vendorId: string) {
    setSelectedVendorId(vendorId);
    if (vendorId && vendorId !== "__CUSTOM__") {
      const found = vendors.find((v) => v.id === vendorId);
      if (found?.defaultCategory) {
        setCategory(found.defaultCategory);
      }
    }
  }

  function handleAddCategory(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = newCategoryName.trim();
    if (!trimmed) return;
    const duplicate = allCategoryOptions.some(
      (c) => c.name.toLowerCase() === trimmed.toLowerCase(),
    );
    if (duplicate) {
      alert(`Category "${trimmed}" already exists.`);
      return;
    }
    const newCat: CustomExpenseCategory = {
      id: `cat-${Date.now()}`,
      name: trimmed,
    };
    onUpdate((prev) => ({
      ...prev,
      customExpenseCategories: [...(prev.customExpenseCategories ?? []), newCat],
    }));
    setCategory(newCat.id);
    setNewCategoryName("");
  }

  function handleDeleteCustomCategory(id: string) {
    if (!window.confirm("Remove this custom expense category? Existing expenses will keep their label.")) {
      return;
    }
    onUpdate((prev) => ({
      ...prev,
      customExpenseCategories: (prev.customExpenseCategories ?? []).filter((c) => c.id !== id),
    }));
    if (category === id) setCategory("OTHER");
  }

  function handleAddVendor(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = newVendorName.trim();
    if (!trimmed) return;
    const duplicate = vendors.some((v) => v.name.toLowerCase() === trimmed.toLowerCase());
    if (duplicate) {
      alert(`Vendor "${trimmed}" already exists.`);
      return;
    }
    const newVendor: ExpenseVendor = {
      id: `vnd-${Date.now()}`,
      name: trimmed,
      phone: newVendorPhone.trim() || undefined,
      defaultCategory: newVendorDefaultCat || undefined,
    };
    onUpdate((prev) => ({
      ...prev,
      vendors: [...(prev.vendors ?? []), newVendor],
    }));
    setSelectedVendorId(newVendor.id);
    if (newVendor.defaultCategory) setCategory(newVendor.defaultCategory);
    setNewVendorName("");
    setNewVendorPhone("");
    setNewVendorDefaultCat("");
  }

  function handleDeleteVendor(id: string) {
    if (!window.confirm("Remove this vendor from the list? Past expenses will keep the vendor name.")) {
      return;
    }
    onUpdate((prev) => ({
      ...prev,
      vendors: (prev.vendors ?? []).filter((v) => v.id !== id),
    }));
    if (selectedVendorId === id) setSelectedVendorId("");
  }

  function handleAddExpense(e: React.FormEvent) {
    e.preventDefault();
    setFormError(null);
    const numAmount = Math.round((Number(amount) + Number.EPSILON) * 100) / 100;
    if (!numAmount || numAmount <= 0) {
      setFormError("Please enter a valid expense amount greater than 0.");
      return;
    }

    const selectedUpi =
      paymentMode === "UPI"
        ? activeUpiAccounts.find((u) => u.id === upiAccountId) ?? activeUpiAccounts[0]
        : undefined;

    const chosenVendor =
      selectedVendorId && selectedVendorId !== "__CUSTOM__"
        ? vendors.find((v) => v.id === selectedVendorId)
        : undefined;

    const resolvedVendorName = chosenVendor
      ? chosenVendor.name
      : customVendorName.trim() || undefined;

    const catLabel = getExpenseCategoryLabel(category, customCategories);

    const entry: DailyExpense = {
      id: `exp-${Date.now()}`,
      outletSlug: workspace.restaurant.slug,
      category,
      description: description.trim() || catLabel,
      amount: numAmount,
      paymentMode,
      upiAccountId: selectedUpi?.id,
      upiAlias: selectedUpi?.alias,
      vendorId: chosenVendor?.id,
      vendorOrStaffName: resolvedVendorName,
      expenseAt: expenseDateTime ? new Date(expenseDateTime).toISOString() : new Date().toISOString(),
      recordedBy: currentUser.fullName,
    };

    onUpdate((prev) => ({
      ...prev,
      expenses: [entry, ...prev.expenses],
    }));

    setAmount("");
    setDescription("");
    setCustomVendorName("");
    setExpenseDateTime(toLocalDateTimeInput(new Date()));
  }

  function handleDeleteExpense(id: string) {
    if (!canDelete) return;
    if (!window.confirm("Delete this expense entry?")) return;
    onUpdate((prev) => ({
      ...prev,
      expenses: prev.expenses.filter((e) => e.id !== id),
    }));
  }

  function applyPreset(preset: "CURRENT_DAY" | "PREV_DAY" | "LAST_7" | "THIS_MONTH" | "ALL") {
    if (preset === "ALL") {
      setFromDate("");
      setFromTime("00:00");
      setToDate("");
      setToTime("23:59");
      return;
    }
    if (preset === "CURRENT_DAY") {
      const w = getBusinessDayWindow(new Date(), cutoffHour);
      setFromDate(w.fromDate);
      setFromTime(w.fromTime);
      setToDate(w.toDate);
      setToTime(w.toTime);
      return;
    }
    if (preset === "PREV_DAY") {
      const w = getBusinessDayWindow(new Date(Date.now() - 86_400_000), cutoffHour);
      setFromDate(w.fromDate);
      setFromTime(w.fromTime);
      setToDate(w.toDate);
      setToTime(w.toTime);
      return;
    }
    if (preset === "THIS_MONTH") {
      const now = new Date();
      const pad = (n: number) => String(n).padStart(2, "0");
      setFromDate(`${now.getFullYear()}-${pad(now.getMonth() + 1)}-01`);
      setFromTime("00:00");
      setToDate(`${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`);
      setToTime("23:59");
      return;
    }
    const wNow = getBusinessDayWindow(new Date(), cutoffHour);
    const wStart = getBusinessDayWindow(new Date(Date.now() - 6 * 86_400_000), cutoffHour);
    setFromDate(wStart.fromDate);
    setFromTime(wStart.fromTime);
    setToDate(wNow.toDate);
    setToTime(wNow.toTime);
  }

  return (
    <main className="page-wrap" style={{ display: "grid", gap: 16 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 10 }}>
        <div>
          <h2 style={{ margin: 0, fontSize: 20 }}>Daily Expenses &amp; Expense Report</h2>
          <div style={{ fontSize: 12, color: "var(--muted)" }}>
            Record daily restaurant expenses by category &amp; vendor (e.g. Raju Chicken). Add custom
            expense categories and manage your vendor list below.
          </div>
        </div>
        <button
          className={`btn ${showManagePanel ? "btn-active" : ""}`}
          onClick={() => setShowManagePanel((v) => !v)}
        >
          {showManagePanel ? "Hide" : "+ Manage"} Categories ({customCategories.length}) &amp; Vendors ({vendors.length})
        </button>
      </div>

      {/* Manage Custom Expense Categories & Vendors */}
      {showManagePanel && (
        <div className="form-grid">
          <div className="panel" style={{ display: "grid", gap: 12 }}>
            <h3 style={{ margin: 0, fontSize: 15 }}>Add Custom Expense Category</h3>
            <form onSubmit={handleAddCategory} style={{ display: "flex", gap: 8 }}>
              <input
                className="input"
                placeholder="e.g. Gas Cylinder, Packaging, Pest Control..."
                value={newCategoryName}
                onChange={(e) => setNewCategoryName(e.target.value)}
              />
              <button type="submit" className="btn btn-primary" style={{ whiteSpace: "nowrap" }}>
                + Add Category
              </button>
            </form>
            {customCategories.length === 0 ? (
              <p style={{ margin: 0, fontSize: 12, color: "var(--muted)" }}>
                No custom categories added yet. All {DEFAULT_CATEGORIES.length} default categories (Oil, Chicken, Vegetables, Rent, Electricity, Staff Incentive, etc.) are already built in.
              </p>
            ) : (
              <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                {customCategories.map((c) => (
                  <span
                    key={c.id}
                    className="badge badge-role"
                    style={{ display: "inline-flex", alignItems: "center", gap: 6, padding: "4px 9px", fontSize: 12 }}
                  >
                    {c.name}
                    <button
                      type="button"
                      onClick={() => handleDeleteCustomCategory(c.id)}
                      style={{
                        border: "none",
                        background: "transparent",
                        color: "var(--danger)",
                        cursor: "pointer",
                        fontWeight: 700,
                        padding: 0,
                      }}
                      title="Delete category"
                    >
                      ×
                    </button>
                  </span>
                ))}
              </div>
            )}
          </div>

          <div className="panel" style={{ display: "grid", gap: 12 }}>
            <h3 style={{ margin: 0, fontSize: 15 }}>Manage Vendors ({vendors.length})</h3>
            <form onSubmit={handleAddVendor} className="form-grid" style={{ alignItems: "end" }}>
              <div className="field">
                <label>Vendor Name *</label>
                <input
                  className="input"
                  placeholder="e.g. Raju Chicken"
                  value={newVendorName}
                  onChange={(e) => setNewVendorName(e.target.value)}
                />
              </div>
              <div className="field">
                <label>Phone (Optional)</label>
                <input
                  className="input"
                  placeholder="e.g. 9876543210"
                  value={newVendorPhone}
                  onChange={(e) => setNewVendorPhone(e.target.value)}
                />
              </div>
              <div className="field">
                <label>Default Category (Optional)</label>
                <select
                  className="select"
                  value={newVendorDefaultCat}
                  onChange={(e) => setNewVendorDefaultCat(e.target.value)}
                >
                  <option value="">None</option>
                  {allCategoryOptions.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>
              <button type="submit" className="btn btn-primary">
                + Add Vendor
              </button>
            </form>

            {vendors.length === 0 ? (
              <p style={{ margin: 0, fontSize: 12, color: "var(--muted)" }}>
                No vendors saved yet. Add your regular suppliers (e.g. Raju Chicken, Sharma Vegetables) to select them quickly while entering expenses.
              </p>
            ) : (
              <table>
                <thead>
                  <tr>
                    <th>Vendor Name</th>
                    <th>Phone</th>
                    <th>Default Category</th>
                    <th>Action</th>
                  </tr>
                </thead>
                <tbody>
                  {vendors.map((v) => (
                    <tr key={v.id}>
                      <td><strong>{v.name}</strong></td>
                      <td>{v.phone || "—"}</td>
                      <td>
                        {v.defaultCategory
                          ? getExpenseCategoryLabel(v.defaultCategory, customCategories)
                          : "—"}
                      </td>
                      <td>
                        <button
                          type="button"
                          className="btn btn-sm btn-danger-outline"
                          onClick={() => handleDeleteVendor(v.id)}
                        >
                          Remove
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      )}

      {/* Add Daily Expense Form */}
      <div className="panel">
        <h3 style={{ margin: "0 0 12px", fontSize: 15 }}>+ Add Daily Expense</h3>
        {formError && <div className="alert-error">{formError}</div>}
        <form onSubmit={handleAddExpense} className="form-grid" style={{ alignItems: "end" }}>
          <div className="field">
            <label>Expense Category *</label>
            <select
              className="select"
              value={category}
              onChange={(e) => setCategory(e.target.value)}
            >
              {allCategoryOptions.map((opt) => (
                <option key={opt.id} value={opt.id}>
                  {opt.name}
                  {opt.isCustom ? " (Custom)" : ""}
                </option>
              ))}
            </select>
          </div>

          <div className="field">
            <label>Vendor / Supplier</label>
            <select
              className="select"
              value={selectedVendorId}
              onChange={(e) => handleSelectVendor(e.target.value)}
            >
              <option value="">— Select Vendor / Staff —</option>
              {vendors.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.name}
                  {v.phone ? ` (${v.phone})` : ""}
                </option>
              ))}
              <option value="__CUSTOM__">Other / One-off Name...</option>
            </select>
          </div>

          {(selectedVendorId === "__CUSTOM__" || (vendors.length === 0 && !selectedVendorId)) && (
            <div className="field">
              <label>Vendor / Staff Name (Optional)</label>
              <input
                className="input"
                placeholder="e.g. Raju Chicken / Staff Name"
                value={customVendorName}
                onChange={(e) => setCustomVendorName(e.target.value)}
              />
            </div>
          )}

          <div className="field">
            <label>Amount *</label>
            <input
              className="input"
              type="number"
              step="0.01"
              min="0.01"
              placeholder="e.g. 2500"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              required
            />
          </div>

          <div className="field">
            <label>Payment Mode</label>
            <select
              className="select"
              value={paymentMode}
              onChange={(e) => setPaymentMode(e.target.value as ExpensePaymentMode)}
            >
              <option value="CASH">Cash</option>
              <option value="UPI">UPI</option>
              <option value="CARD">Card</option>
              <option value="BANK_TRANSFER">Bank Transfer</option>
            </select>
          </div>

          {paymentMode === "UPI" && activeUpiAccounts.length > 0 && (
            <div className="field">
              <label>UPI Account</label>
              <select
                className="select"
                value={upiAccountId}
                onChange={(e) => setUpiAccountId(e.target.value)}
              >
                {activeUpiAccounts.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.alias} ({u.upiId})
                  </option>
                ))}
              </select>
            </div>
          )}

          <div className="field">
            <label>Description / Particulars</label>
            <input
              className="input"
              placeholder="e.g. 15kg Chicken / March Shop Rent"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
            />
          </div>

          <div className="field">
            <label>Date &amp; Time</label>
            <input
              className="input"
              type="datetime-local"
              value={expenseDateTime}
              onChange={(e) => setExpenseDateTime(e.target.value)}
            />
          </div>

          <button type="submit" className="btn btn-primary">
            Add Expense
          </button>
        </form>
      </div>

      {/* Filter Bar */}
      <div
        className="panel"
        style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "end", justifyContent: "space-between" }}
      >
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "end" }}>
          <div className="field">
            <label>From Date</label>
            <input className="input" type="date" value={fromDate} onChange={(e) => setFromDate(e.target.value)} />
          </div>
          <div className="field">
            <label>From Time</label>
            <input className="input" type="time" value={fromTime} onChange={(e) => setFromTime(e.target.value)} />
          </div>
          <div className="field">
            <label>To Date</label>
            <input className="input" type="date" value={toDate} onChange={(e) => setToDate(e.target.value)} />
          </div>
          <div className="field">
            <label>To Time</label>
            <input className="input" type="time" value={toTime} onChange={(e) => setToTime(e.target.value)} />
          </div>
          <div className="field">
            <label>Category</label>
            <select
              className="select"
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value)}
            >
              <option value="ALL">All Categories</option>
              {allCategoryOptions.map((opt) => (
                <option key={opt.id} value={opt.id}>
                  {opt.name}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label>Vendor</label>
            <select
              className="select"
              value={vendorFilter}
              onChange={(e) => setVendorFilter(e.target.value)}
            >
              <option value="ALL">All Vendors</option>
              {allVendorFilterOptions.map((vName) => (
                <option key={vName} value={vName}>
                  {vName}
                </option>
              ))}
            </select>
          </div>
          {canViewAllOutlets && (
            <div className="field">
              <label>Outlet Scope</label>
              <select
                className="select"
                value={outletScope}
                onChange={(e) => setOutletScope(e.target.value)}
              >
                <option value="ALL_CLIENT_OUTLETS">
                  All Outlets ({clientOutlets.length})
                </option>
                {clientOutlets.map((o) => (
                  <option key={o.restaurant.slug} value={o.restaurant.slug}>
                    {o.restaurant.name}
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
          <button className="btn btn-sm" onClick={() => applyPreset("CURRENT_DAY")}>Current Business Day</button>
          <button className="btn btn-sm" onClick={() => applyPreset("PREV_DAY")}>Yesterday</button>
          <button className="btn btn-sm" onClick={() => applyPreset("LAST_7")}>Last 7 Days</button>
          <button className="btn btn-sm" onClick={() => applyPreset("THIS_MONTH")}>This Month</button>
          <button className="btn btn-sm" onClick={() => applyPreset("ALL")}>All Time</button>
        </div>
      </div>

      {/* Expense KPI Cards */}
      <div className="kpi-grid">
        <div className="kpi-card">
          <div className="kpi-label">Total Expenses (Selected Window)</div>
          <div className="kpi-value" style={{ color: "var(--danger)" }}>
            {fmt(expenseReport.totalExpenses)}
          </div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">Expense Entries</div>
          <div className="kpi-value">{expenseReport.expenseCount}</div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">Paid via Cash</div>
          <div className="kpi-value">{fmt(expenseReport.byPaymentMode.CASH)}</div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">Paid via UPI / Card / Bank</div>
          <div className="kpi-value">
            {fmt(
              expenseReport.byPaymentMode.UPI +
                expenseReport.byPaymentMode.CARD +
                expenseReport.byPaymentMode.BANK_TRANSFER,
            )}
          </div>
        </div>
      </div>

      {/* Category-wise & Vendor-wise Expense Reports */}
      <div className="form-grid">
        <div className="panel">
          <h3 style={{ margin: "0 0 10px", fontSize: 15 }}>Category-Wise Expense Report</h3>
          {expenseReport.byCategory.length === 0 ? (
            <p style={{ color: "var(--muted)", margin: 0, fontSize: 13 }}>
              No expenses recorded in this window.
            </p>
          ) : (
            <table>
              <thead>
                <tr>
                  <th>Category</th>
                  <th>Entries</th>
                  <th>Total Amount</th>
                  <th>Share</th>
                </tr>
              </thead>
              <tbody>
                {expenseReport.byCategory.map((row) => {
                  const pct =
                    expenseReport.totalExpenses > 0
                      ? ((row.amount / expenseReport.totalExpenses) * 100).toFixed(1)
                      : "0.0";
                  return (
                    <tr key={row.category}>
                      <td>
                        <strong>{getExpenseCategoryLabel(row.category, scopedCustomCategories)}</strong>
                      </td>
                      <td>{row.count}</td>
                      <td><strong>{fmt(row.amount)}</strong></td>
                      <td>{pct}%</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>

        <div className="panel">
          <h3 style={{ margin: "0 0 10px", fontSize: 15 }}>Vendor-Wise Expense Report</h3>
          {expenseReport.byVendor.length === 0 ? (
            <p style={{ color: "var(--muted)", margin: 0, fontSize: 13 }}>
              No vendor-tagged expenses in this window.
            </p>
          ) : (
            <table>
              <thead>
                <tr>
                  <th>Vendor / Staff</th>
                  <th>Entries</th>
                  <th>Total Paid</th>
                </tr>
              </thead>
              <tbody>
                {expenseReport.byVendor.map((row) => (
                  <tr key={row.vendorName}>
                    <td><strong>{row.vendorName}</strong></td>
                    <td>{row.count}</td>
                    <td><strong>{fmt(row.amount)}</strong></td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>

      {/* Detailed Expense Entries */}
      <div className="panel">
        <h3 style={{ margin: "0 0 10px", fontSize: 15 }}>
          Expense Ledger ({filteredExpenses.length})
        </h3>
        {filteredExpenses.length === 0 ? (
          <p style={{ color: "var(--muted)", margin: 0, fontSize: 13 }}>
            No expense entries in the selected date &amp; time window.
          </p>
        ) : (
          <table>
            <thead>
              <tr>
                <th>Date / Time</th>
                {canViewAllOutlets && outletScope === "ALL_CLIENT_OUTLETS" && <th>Outlet</th>}
                <th>Category</th>
                <th>Description</th>
                <th>Vendor / Staff</th>
                <th>Mode</th>
                <th>Amount</th>
                <th>Recorded By</th>
                {canDelete && <th>Action</th>}
              </tr>
            </thead>
            <tbody>
              {filteredExpenses.map((e) => (
                <tr key={e.id}>
                  <td>{e.expenseAt.replace("T", " ").slice(0, 16)}</td>
                  {canViewAllOutlets && outletScope === "ALL_CLIENT_OUTLETS" && (
                    <td>{e._outletName}</td>
                  )}
                  <td>
                    <span className="badge badge-role">
                      {getExpenseCategoryLabel(e.category, scopedCustomCategories)}
                    </span>
                  </td>
                  <td><strong>{e.description}</strong></td>
                  <td>{e.vendorOrStaffName || "—"}</td>
                  <td>
                    {e.paymentMode.replace("_", " ")}
                    {e.upiAlias && (
                      <div style={{ fontSize: 11, color: "var(--primary)" }}>{e.upiAlias}</div>
                    )}
                  </td>
                  <td style={{ color: "var(--danger)", fontWeight: 700 }}>{fmt(e.amount)}</td>
                  <td>{e.recordedBy}</td>
                  {canDelete && (
                    <td>
                      {e._outletSlug === workspace.restaurant.slug && (
                        <button
                          className="btn btn-sm btn-danger-outline"
                          onClick={() => handleDeleteExpense(e.id)}
                        >
                          Delete
                        </button>
                      )}
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </main>
  );
}
