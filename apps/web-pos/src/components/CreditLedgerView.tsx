import React, { useMemo, useState } from "react";
import {
  formatCurrency,
  getBusinessDayWindow,
  isWithinDateTimeRange,
  type CreditSettlement,
} from "@yam/domain-core";
import type { ExtendedBill, RestaurantWorkspace, UserAccount } from "../types";

interface CreditLedgerViewProps {
  workspace: RestaurantWorkspace;
  currentUser: UserAccount;
  onUpdate: (updater: (prev: RestaurantWorkspace) => RestaurantWorkspace) => void;
}

function toLocalDateTimeInput(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

function normalizeCustomerKey(name?: string, phone?: string): string {
  const digits = (phone ?? "").replace(/\D/g, "");
  if (digits.length >= 6) return `phone:${digits}`;
  return `name:${(name ?? "unknown").trim().toLowerCase()}`;
}

interface CustomerAccountRow {
  key: string;
  name: string;
  phone: string;
  openBillsCount: number;
  totalBillsCount: number;
  windowCreditBilled: number;
  windowPaid: number;
  overallCreditBilled: number;
  overallPaid: number;
  overallRemaining: number;
}

export function CreditLedgerView({ workspace, currentUser, onUpdate }: CreditLedgerViewProps) {
  const cutoffHour = workspace.restaurant.businessDayCutoffHour ?? 5;
  const fmt = (n: number) => formatCurrency(n, workspace.restaurant.taxProfile.currency);
  const activeUpiAccounts = useMemo(
    () => workspace.upiAccounts.filter((u) => u.active),
    [workspace.upiAccounts],
  );

  // Page-wide Date + Time + Search + Status + Payment Mode filters
  const [fromDate, setFromDate] = useState<string>("");
  const [fromTime, setFromTime] = useState<string>("00:00");
  const [toDate, setToDate] = useState<string>("");
  const [toTime, setToTime] = useState<string>("23:59");
  const [search, setSearch] = useState<string>("");
  const [statusFilter, setStatusFilter] = useState<"ALL" | "PENDING" | "PARTIAL" | "SETTLED">("ALL");
  const [paymentModeFilter, setPaymentModeFilter] = useState<"ALL" | "CASH" | "UPI" | "CARD">("ALL");

  // Single-bill or Customer lump-sum payment modal state
  const [settlingBill, setSettlingBill] = useState<ExtendedBill | null>(null);
  const [settlingCustomer, setSettlingCustomer] = useState<CustomerAccountRow | null>(null);
  const [payAmount, setPayAmount] = useState<string>("");
  const [payMethod, setPayMethod] = useState<"CASH" | "UPI" | "CARD">("CASH");
  const [payUpiId, setPayUpiId] = useState<string>("");
  const [payDateTime, setPayDateTime] = useState<string>(() => toLocalDateTimeInput(new Date()));
  const [payNote, setPayNote] = useState<string>("");
  const [payError, setPayError] = useState<string | null>(null);

  const hasDateFilter = Boolean(fromDate || toDate);

  // All finalized credit bills (with overall paid/remaining computed from ALL settlements)
  const allEnrichedCreditBills = useMemo(() => {
    const bills = workspace.bills.filter(
      (b) => b.status === "FINALIZED" && b.payments.some((p) => p.method === "CREDIT_TAB"),
    );
    return bills.map((b) => {
      const creditTotal = round2(
        b.payments
          .filter((p) => p.method === "CREDIT_TAB")
          .reduce((sum, p) => sum + p.amount, 0),
      );
      const paid = round2(
        workspace.creditSettlements
          .filter((s) => s.billId === b.id)
          .reduce((sum, s) => sum + s.amount, 0),
      );
      const remaining = round2(Math.max(0, creditTotal - paid));
      const computedStatus: "PENDING" | "PARTIAL" | "SETTLED" =
        remaining <= 0.01 ? "SETTLED" : paid > 0 ? "PARTIAL" : "PENDING";
      const customerKey = normalizeCustomerKey(b.creditCustomer?.name, b.creditCustomer?.phone);
      return {
        bill: b,
        customerKey,
        creditTotal,
        paid,
        remaining,
        computedStatus,
      };
    });
  }, [workspace.bills, workspace.creditSettlements]);

  // Date-filtered Credit Bills + Search + Status
  const filteredBills = useMemo(() => {
    const q = search.trim().toLowerCase();
    return allEnrichedCreditBills.filter((entry) => {
      if (!isWithinDateTimeRange(entry.bill.issuedAt, fromDate, fromTime, toDate, toTime)) {
        return false;
      }
      if (statusFilter !== "ALL" && entry.computedStatus !== statusFilter) return false;
      if (!q) return true;
      const name = (entry.bill.creditCustomer?.name ?? "").toLowerCase();
      const phone = (entry.bill.creditCustomer?.phone ?? "").toLowerCase();
      const billNo = entry.bill.billNumber.toLowerCase();
      return name.includes(q) || phone.includes(q) || billNo.includes(q);
    });
  }, [allEnrichedCreditBills, fromDate, fromTime, toDate, toTime, statusFilter, search]);

  // Date-filtered Credit Payment History + Search + Payment Mode
  const filteredSettlements = useMemo(() => {
    const q = search.trim().toLowerCase();
    return workspace.creditSettlements.filter((s) => {
      if (!isWithinDateTimeRange(s.paidAt, fromDate, fromTime, toDate, toTime)) return false;
      if (paymentModeFilter !== "ALL" && s.method !== paymentModeFilter) return false;
      if (!q) return true;
      return (
        s.customerName.toLowerCase().includes(q) ||
        s.customerPhone.toLowerCase().includes(q) ||
        s.billNumber.toLowerCase().includes(q) ||
        (s.upiAlias ?? "").toLowerCase().includes(q) ||
        (s.note ?? "").toLowerCase().includes(q)
      );
    });
  }, [workspace.creditSettlements, fromDate, fromTime, toDate, toTime, paymentModeFilter, search]);

  // Customer-Wise Credit Summary (supports multiple bills + partial payments + repeat credit + date/search/status filters)
  const filteredCustomerSummary: CustomerAccountRow[] = useMemo(() => {
    const map = new Map<string, CustomerAccountRow>();

    for (const entry of allEnrichedCreditBills) {
      const name = entry.bill.creditCustomer?.name || "Unknown Customer";
      const phone = entry.bill.creditCustomer?.phone || "—";
      const inDateWindow = isWithinDateTimeRange(
        entry.bill.issuedAt,
        fromDate,
        fromTime,
        toDate,
        toTime,
      );
      const cur = map.get(entry.customerKey) ?? {
        key: entry.customerKey,
        name,
        phone,
        openBillsCount: 0,
        totalBillsCount: 0,
        windowCreditBilled: 0,
        windowPaid: 0,
        overallCreditBilled: 0,
        overallPaid: 0,
        overallRemaining: 0,
      };
      cur.totalBillsCount += 1;
      if (entry.remaining > 0.01) cur.openBillsCount += 1;
      cur.overallCreditBilled = round2(cur.overallCreditBilled + entry.creditTotal);
      cur.overallPaid = round2(cur.overallPaid + entry.paid);
      cur.overallRemaining = round2(cur.overallRemaining + entry.remaining);
      if (inDateWindow) {
        cur.windowCreditBilled = round2(cur.windowCreditBilled + entry.creditTotal);
      }
      map.set(entry.customerKey, cur);
    }

    for (const s of workspace.creditSettlements) {
      if (!isWithinDateTimeRange(s.paidAt, fromDate, fromTime, toDate, toTime)) continue;
      const key = normalizeCustomerKey(s.customerName, s.customerPhone);
      const cur = map.get(key);
      if (cur) {
        cur.windowPaid = round2(cur.windowPaid + s.amount);
      }
    }

    const q = search.trim().toLowerCase();
    return Array.from(map.values())
      .filter((c) => {
        if (hasDateFilter && c.windowCreditBilled === 0 && c.windowPaid === 0) return false;
        if (statusFilter === "PENDING" && !(c.overallRemaining > 0.01 && c.overallPaid === 0)) return false;
        if (statusFilter === "PARTIAL" && !(c.overallRemaining > 0.01 && c.overallPaid > 0)) return false;
        if (statusFilter === "SETTLED" && c.overallRemaining > 0.01) return false;
        if (!q) return true;
        return c.name.toLowerCase().includes(q) || c.phone.toLowerCase().includes(q);
      })
      .sort((a, b) => b.overallRemaining - a.overallRemaining);
  }, [
    allEnrichedCreditBills,
    workspace.creditSettlements,
    fromDate,
    fromTime,
    toDate,
    toTime,
    hasDateFilter,
    statusFilter,
    search,
  ]);

  const totalPendingFiltered = useMemo(
    () => round2(filteredBills.reduce((sum, e) => sum + e.remaining, 0)),
    [filteredBills],
  );
  const pendingBillsCount = useMemo(
    () => filteredBills.filter((e) => e.remaining > 0.01).length,
    [filteredBills],
  );
  const totalRecoveredFiltered = useMemo(
    () => round2(filteredSettlements.reduce((sum, s) => sum + s.amount, 0)),
    [filteredSettlements],
  );
  const totalBilledFiltered = useMemo(
    () => round2(filteredBills.reduce((sum, e) => sum + e.creditTotal, 0)),
    [filteredBills],
  );

  function applyPreset(preset: "ALL" | "CURRENT_DAY" | "PREV_DAY" | "LAST_7" | "THIS_MONTH") {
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

  function openBillSettleModal(bill: ExtendedBill, remaining: number) {
    setSettlingCustomer(null);
    setSettlingBill(bill);
    setPayAmount(String(remaining));
    setPayMethod("CASH");
    setPayUpiId(activeUpiAccounts[0]?.id ?? "");
    setPayDateTime(toLocalDateTimeInput(new Date()));
    setPayNote("");
    setPayError(null);
  }

  function openCustomerLumpSumModal(customer: CustomerAccountRow) {
    setSettlingBill(null);
    setSettlingCustomer(customer);
    setPayAmount(String(customer.overallRemaining));
    setPayMethod("CASH");
    setPayUpiId(activeUpiAccounts[0]?.id ?? "");
    setPayDateTime(toLocalDateTimeInput(new Date()));
    setPayNote("");
    setPayError(null);
  }

  function closeModal() {
    setSettlingBill(null);
    setSettlingCustomer(null);
    setPayError(null);
  }

  function handleRecordSettlement(e: React.FormEvent) {
    e.preventDefault();
    setPayError(null);

    const amountNum = round2(Number(payAmount));
    if (!amountNum || amountNum <= 0) {
      setPayError("Please enter a valid payment amount greater than 0.");
      return;
    }

    let selectedUpi = undefined;
    if (payMethod === "UPI") {
      selectedUpi = activeUpiAccounts.find((u) => u.id === payUpiId);
      if (activeUpiAccounts.length > 0 && !selectedUpi) {
        setPayError("Please select the active UPI account that received this payment.");
        return;
      }
    }

    const paidAtIso = payDateTime ? new Date(payDateTime).toISOString() : new Date().toISOString();

    // Case 1: Single bill settlement
    if (settlingBill) {
      const billEntry = allEnrichedCreditBills.find((x) => x.bill.id === settlingBill.id);
      const maxRemaining = billEntry?.remaining ?? settlingBill.calculation.grandTotal;
      if (amountNum > maxRemaining + 0.01) {
        setPayError(`Amount cannot exceed pending balance (${fmt(maxRemaining)}).`);
        return;
      }

      const settlement: CreditSettlement = {
        id: `cs-${Date.now()}`,
        billId: settlingBill.id,
        billNumber: settlingBill.billNumber,
        outletSlug: workspace.restaurant.slug,
        customerName: settlingBill.creditCustomer?.name ?? "Customer",
        customerPhone: settlingBill.creditCustomer?.phone ?? "",
        amount: amountNum,
        method: payMethod,
        paidAt: paidAtIso,
        receivedBy: currentUser.fullName,
        note: payNote.trim() || undefined,
        upiAccountId: selectedUpi?.id,
        upiAlias: selectedUpi?.alias,
        upiId: selectedUpi?.upiId,
        upiProvider: selectedUpi?.provider,
        upiBankName: selectedUpi?.bankName,
      };

      const newPaid = round2((billEntry?.paid ?? 0) + amountNum);
      const newRemaining = round2(
        Math.max(0, (billEntry?.creditTotal ?? settlingBill.calculation.grandTotal) - newPaid),
      );
      const newStatus: "PENDING" | "PARTIAL" | "SETTLED" =
        newRemaining <= 0.01 ? "SETTLED" : newPaid > 0 ? "PARTIAL" : "PENDING";

      onUpdate((prev) => ({
        ...prev,
        creditSettlements: [settlement, ...prev.creditSettlements],
        bills: prev.bills.map((b) =>
          b.id === settlingBill.id ? { ...b, creditPaidAmount: newPaid, creditStatus: newStatus } : b,
        ),
      }));
      closeModal();
      return;
    }

    // Case 2: Customer lump-sum settlement (FIFO across oldest open bills of this customer)
    if (settlingCustomer) {
      if (amountNum > settlingCustomer.overallRemaining + 0.01) {
        setPayError(
          `Amount cannot exceed ${settlingCustomer.name}'s total pending balance (${fmt(settlingCustomer.overallRemaining)}).`,
        );
        return;
      }

      const openBillsOldestFirst = allEnrichedCreditBills
        .filter((e) => e.customerKey === settlingCustomer.key && e.remaining > 0.01)
        .sort((a, b) => a.bill.issuedAt.localeCompare(b.bill.issuedAt));

      let remainingToAllocate = amountNum;
      const newSettlements: CreditSettlement[] = [];
      const updatedBillMap = new Map<string, { paid: number; status: "PENDING" | "PARTIAL" | "SETTLED" }>();

      openBillsOldestFirst.forEach((entry, idx) => {
        if (remainingToAllocate <= 0.005) return;
        const applied = round2(Math.min(entry.remaining, remainingToAllocate));
        remainingToAllocate = round2(remainingToAllocate - applied);

        newSettlements.push({
          id: `cs-${Date.now()}-${idx}`,
          billId: entry.bill.id,
          billNumber: entry.bill.billNumber,
          outletSlug: workspace.restaurant.slug,
          customerName: settlingCustomer.name,
          customerPhone: settlingCustomer.phone,
          amount: applied,
          method: payMethod,
          paidAt: paidAtIso,
          receivedBy: currentUser.fullName,
          note: payNote.trim() || "Customer account payment",
          upiAccountId: selectedUpi?.id,
          upiAlias: selectedUpi?.alias,
          upiId: selectedUpi?.upiId,
          upiProvider: selectedUpi?.provider,
          upiBankName: selectedUpi?.bankName,
        });

        const nextPaid = round2(entry.paid + applied);
        const nextRem = round2(Math.max(0, entry.creditTotal - nextPaid));
        updatedBillMap.set(entry.bill.id, {
          paid: nextPaid,
          status: nextRem <= 0.01 ? "SETTLED" : nextPaid > 0 ? "PARTIAL" : "PENDING",
        });
      });

      onUpdate((prev) => ({
        ...prev,
        creditSettlements: [...newSettlements, ...prev.creditSettlements],
        bills: prev.bills.map((b) => {
          const upd = updatedBillMap.get(b.id);
          return upd ? { ...b, creditPaidAmount: upd.paid, creditStatus: upd.status } : b;
        }),
      }));
      closeModal();
    }
  }

  return (
    <main className="page-wrap" style={{ display: "grid", gap: 16 }}>
      <div>
        <h2 style={{ margin: 0, fontSize: 20 }}>Customer Credit Ledger (Pending Bills &amp; Recoveries)</h2>
        <div style={{ fontSize: 12, color: "var(--muted)" }}>
          Track multi-bill customer credit, partial payments, repeat credit bills, and later recoveries.
          All filters below apply across Customer Summary, Credit Bills, and Credit Payment History.
        </div>
      </div>

      {/* Unified Date + Time + Search + Status + Mode Filter Bar */}
      <div className="panel" style={{ display: "grid", gap: 12 }}>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "end", justifyContent: "space-between" }}>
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
          </div>
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
            <button className={`btn btn-sm ${!hasDateFilter ? "btn-active" : ""}`} onClick={() => applyPreset("ALL")}>All Time</button>
            <button className="btn btn-sm" onClick={() => applyPreset("CURRENT_DAY")}>Current Business Day</button>
            <button className="btn btn-sm" onClick={() => applyPreset("PREV_DAY")}>Yesterday</button>
            <button className="btn btn-sm" onClick={() => applyPreset("LAST_7")}>Last 7 Days</button>
            <button className="btn btn-sm" onClick={() => applyPreset("THIS_MONTH")}>This Month</button>
          </div>
        </div>

        <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "end", borderTop: "1px solid var(--border)", paddingTop: 10 }}>
          <div className="field" style={{ flex: 1, minWidth: 240 }}>
            <label>Search Customer Name, Phone, Bill #, or Note (Applies to all sections)</label>
            <input
              className="input"
              placeholder="Type customer name, phone number, or bill #..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
          <div className="field">
            <label>Credit Status</label>
            <div style={{ display: "flex", gap: 4 }}>
              {(["ALL", "PENDING", "PARTIAL", "SETTLED"] as const).map((st) => (
                <button
                  key={st}
                  className={`btn btn-sm ${statusFilter === st ? "btn-active" : ""}`}
                  onClick={() => setStatusFilter(st)}
                >
                  {st}
                </button>
              ))}
            </div>
          </div>
          <div className="field">
            <label>Payment Mode (History)</label>
            <select
              className="select"
              style={{ width: "auto" }}
              value={paymentModeFilter}
              onChange={(e) => setPaymentModeFilter(e.target.value as "ALL" | "CASH" | "UPI" | "CARD")}
            >
              <option value="ALL">All Modes</option>
              <option value="CASH">Cash</option>
              <option value="UPI">UPI</option>
              <option value="CARD">Card</option>
            </select>
          </div>
          {(search || statusFilter !== "ALL" || paymentModeFilter !== "ALL" || hasDateFilter) && (
            <button
              className="btn btn-sm"
              onClick={() => {
                setSearch("");
                setStatusFilter("ALL");
                setPaymentModeFilter("ALL");
                applyPreset("ALL");
              }}
            >
              Reset All Filters
            </button>
          )}
        </div>
      </div>

      {/* KPIs */}
      <div className="kpi-grid">
        <div className="kpi-card">
          <div className="kpi-label">Outstanding Credit (Matching Filter)</div>
          <div className="kpi-value" style={{ color: totalPendingFiltered > 0 ? "var(--danger)" : "var(--success)" }}>
            {fmt(totalPendingFiltered)}
          </div>
          <div style={{ fontSize: 11, color: "var(--muted)" }}>{pendingBillsCount} open bill(s)</div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">Total Credit Billed (Window)</div>
          <div className="kpi-value">{fmt(totalBilledFiltered)}</div>
          <div style={{ fontSize: 11, color: "var(--muted)" }}>{filteredBills.length} bill(s)</div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">Credit Recovered (Window)</div>
          <div className="kpi-value" style={{ color: "var(--success)" }}>{fmt(totalRecoveredFiltered)}</div>
          <div style={{ fontSize: 11, color: "var(--muted)" }}>{filteredSettlements.length} payment(s)</div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">Customers with Open Balance</div>
          <div className="kpi-value">
            {filteredCustomerSummary.filter((c) => c.overallRemaining > 0.01).length}
          </div>
        </div>
      </div>

      {/* Customer-Wise Credit Summary */}
      <div className="panel">
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 10 }}>
          <h3 style={{ margin: 0, fontSize: 15 }}>
            Customer-Wise Credit Summary ({filteredCustomerSummary.length})
          </h3>
          <span style={{ fontSize: 11, color: "var(--muted)" }}>
            Aggregates all bills, partial payments &amp; repeat credits per customer
          </span>
        </div>
        {filteredCustomerSummary.length === 0 ? (
          <p style={{ color: "var(--muted)", margin: 0, fontSize: 13 }}>
            No customers match the current search and date filters.
          </p>
        ) : (
          <table>
            <thead>
              <tr>
                <th>Customer Name</th>
                <th>Phone Number</th>
                <th>Open / Total Bills</th>
                {hasDateFilter && <th>Window Credit / Paid</th>}
                <th>Total Credit Taken</th>
                <th>Total Paid</th>
                <th>Net Pending Balance</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {filteredCustomerSummary.map((c) => (
                <tr key={c.key}>
                  <td><strong>{c.name}</strong></td>
                  <td>{c.phone}</td>
                  <td>{c.openBillsCount} / {c.totalBillsCount}</td>
                  {hasDateFilter && (
                    <td style={{ fontSize: 12 }}>
                      {fmt(c.windowCreditBilled)} / <span style={{ color: "var(--success)" }}>{fmt(c.windowPaid)}</span>
                    </td>
                  )}
                  <td>{fmt(c.overallCreditBilled)}</td>
                  <td style={{ color: "var(--success)" }}>{fmt(c.overallPaid)}</td>
                  <td>
                    <strong style={{ color: c.overallRemaining > 0.01 ? "var(--danger)" : "var(--success)" }}>
                      {fmt(c.overallRemaining)}
                    </strong>
                  </td>
                  <td style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                    <button
                      className="btn btn-sm"
                      onClick={() => setSearch(c.phone !== "—" ? c.phone : c.name)}
                    >
                      Lookup Account
                    </button>
                    {c.overallRemaining > 0.01 && (
                      <button
                        className="btn btn-sm btn-primary"
                        onClick={() => openCustomerLumpSumModal(c)}
                      >
                        Settle Balance
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {/* Credit Bills Table */}
      <div className="panel">
        <h3 style={{ margin: "0 0 10px", fontSize: 15 }}>Credit Bills ({filteredBills.length})</h3>
        {filteredBills.length === 0 ? (
          <p style={{ color: "var(--muted)", margin: 0, fontSize: 13 }}>
            No credit bills match this filter. Select <strong>CREDIT</strong> as the payment mode during billing to create a credit bill.
          </p>
        ) : (
          <table>
            <thead>
              <tr>
                <th>Bill Date</th>
                <th>Bill #</th>
                <th>Customer</th>
                <th>Phone</th>
                <th>Bill Total</th>
                <th>Paid</th>
                <th>Pending Balance</th>
                <th>Status</th>
                <th>Action</th>
              </tr>
            </thead>
            <tbody>
              {filteredBills.map(({ bill, creditTotal, paid, remaining, computedStatus }) => (
                <tr key={bill.id}>
                  <td>{bill.issuedAt.replace("T", " ").slice(0, 16)}</td>
                  <td><strong>{bill.billNumber}</strong></td>
                  <td><strong>{bill.creditCustomer?.name || "—"}</strong></td>
                  <td>{bill.creditCustomer?.phone || "—"}</td>
                  <td>{fmt(creditTotal)}</td>
                  <td style={{ color: "var(--success)" }}>{fmt(paid)}</td>
                  <td>
                    <strong style={{ color: remaining > 0.01 ? "var(--danger)" : "var(--success)" }}>
                      {fmt(remaining)}
                    </strong>
                  </td>
                  <td>
                    <span
                      className={`badge ${
                        computedStatus === "SETTLED"
                          ? "badge-veg"
                          : computedStatus === "PARTIAL"
                            ? "badge-role"
                            : "badge-nonveg"
                      }`}
                    >
                      {computedStatus}
                    </span>
                  </td>
                  <td>
                    {remaining > 0.01 ? (
                      <button
                        className="btn btn-sm btn-primary"
                        onClick={() => openBillSettleModal(bill, remaining)}
                      >
                        Record Payment
                      </button>
                    ) : (
                      <span style={{ fontSize: 12, color: "var(--muted)" }}>Paid in Full</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {/* Credit Payment History */}
      <div className="panel">
        <h3 style={{ margin: "0 0 10px", fontSize: 15 }}>
          Credit Payment History ({filteredSettlements.length})
        </h3>
        {filteredSettlements.length === 0 ? (
          <p style={{ color: "var(--muted)", margin: 0, fontSize: 13 }}>
            No credit payments match the current search, mode, and date filters.
          </p>
        ) : (
          <table>
            <thead>
              <tr>
                <th>Payment Date / Time</th>
                <th>Bill #</th>
                <th>Customer</th>
                <th>Mode / UPI Account</th>
                <th>Amount Received</th>
                <th>Received By</th>
                <th>Note</th>
              </tr>
            </thead>
            <tbody>
              {filteredSettlements.map((s) => (
                <tr key={s.id}>
                  <td>{s.paidAt.replace("T", " ").slice(0, 16)}</td>
                  <td><strong>{s.billNumber}</strong></td>
                  <td>
                    <strong>{s.customerName}</strong>
                    {s.customerPhone && (
                      <div style={{ fontSize: 11, color: "var(--muted)" }}>{s.customerPhone}</div>
                    )}
                  </td>
                  <td>
                    <strong>{s.method}</strong>
                    {s.method === "UPI" && s.upiAlias && (
                      <div style={{ fontSize: 11, color: "var(--primary)" }}>
                        {s.upiAlias} ({s.upiId})
                      </div>
                    )}
                  </td>
                  <td style={{ color: "var(--success)", fontWeight: 700 }}>{fmt(s.amount)}</td>
                  <td>{s.receivedBy}</td>
                  <td>{s.note || "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {/* Record Credit Payment Modal (Single Bill or Customer Lump-Sum FIFO) */}
      {(settlingBill || settlingCustomer) && (
        <div className="modal-backdrop">
          <div className="panel" style={{ maxWidth: 480, width: "100%" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
              <strong>
                {settlingBill
                  ? `Record Credit Payment — ${settlingBill.billNumber}`
                  : `Settle Customer Account — ${settlingCustomer?.name}`}
              </strong>
              <button className="btn btn-sm" onClick={closeModal}>
                Close
              </button>
            </div>
            <div style={{ fontSize: 13, color: "var(--muted)", marginBottom: 12 }}>
              {settlingBill ? (
                <>
                  Customer: <strong>{settlingBill.creditCustomer?.name}</strong> (
                  {settlingBill.creditCustomer?.phone})
                </>
              ) : (
                <>
                  Customer: <strong>{settlingCustomer?.name}</strong> ({settlingCustomer?.phone}) •{" "}
                  <strong>{settlingCustomer?.openBillsCount}</strong> open bill(s), Total Pending:{" "}
                  <strong style={{ color: "var(--danger)" }}>
                    {fmt(settlingCustomer?.overallRemaining ?? 0)}
                  </strong>
                  <div style={{ fontSize: 11, marginTop: 4 }}>
                    Partial or full payments are automatically applied to the oldest pending bills first.
                  </div>
                </>
              )}
            </div>

            {payError && <div className="alert-error">{payError}</div>}

            <form onSubmit={handleRecordSettlement} style={{ display: "grid", gap: 12 }}>
              <div className="field">
                <label>Amount Received *</label>
                <input
                  className="input"
                  type="number"
                  step="0.01"
                  min="0.01"
                  value={payAmount}
                  onChange={(e) => setPayAmount(e.target.value)}
                  required
                />
              </div>

              <div className="field">
                <label>Payment Mode *</label>
                <div style={{ display: "flex", gap: 6 }}>
                  {(["CASH", "UPI", "CARD"] as const).map((m) => (
                    <button
                      type="button"
                      key={m}
                      className={`btn btn-sm ${payMethod === m ? "btn-active" : ""}`}
                      style={{ flex: 1 }}
                      onClick={() => setPayMethod(m)}
                    >
                      {m}
                    </button>
                  ))}
                </div>
              </div>

              {payMethod === "UPI" && (
                <div className="field">
                  <label>Select UPI Account *</label>
                  {activeUpiAccounts.length === 0 ? (
                    <div style={{ fontSize: 12, color: "var(--warn)" }}>
                      No active UPI accounts configured in Settings. Payment will be recorded under Default UPI.
                    </div>
                  ) : (
                    <select
                      className="select"
                      value={payUpiId}
                      onChange={(e) => setPayUpiId(e.target.value)}
                    >
                      {activeUpiAccounts.map((u) => (
                        <option key={u.id} value={u.id}>
                          {u.alias} — {u.provider} ({u.upiId}{u.bankName ? ` • ${u.bankName}` : ""})
                        </option>
                      ))}
                    </select>
                  )}
                </div>
              )}

              <div className="field">
                <label>Payment Date &amp; Time (Reflected on this day&apos;s report) *</label>
                <input
                  className="input"
                  type="datetime-local"
                  value={payDateTime}
                  onChange={(e) => setPayDateTime(e.target.value)}
                  required
                />
              </div>

              <div className="field">
                <label>Note (Optional)</label>
                <input
                  className="input"
                  placeholder="e.g. Paid cash at counter / UTR #..."
                  value={payNote}
                  onChange={(e) => setPayNote(e.target.value)}
                />
              </div>

              <div style={{ display: "flex", gap: 8, justifyContent: "flex-end", marginTop: 4 }}>
                <button type="button" className="btn" onClick={closeModal}>
                  Cancel
                </button>
                <button type="submit" className="btn btn-success">
                  Save Payment Entry
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </main>
  );
}
