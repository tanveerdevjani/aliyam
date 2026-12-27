import React, { useMemo, useState } from "react";
import {
  formatCurrency,
  generateExpenseReport,
  generateZReport,
  getBusinessDayWindow,
  getExpenseCategoryLabel,
  isWithinDateTimeRange,
  type CreditSettlement,
  type DailyExpense,
} from "@yam/domain-core";
import { isAggregator, type ExtendedBill, type RestaurantWorkspace, type UserRole } from "../types";

interface DashboardViewProps {
  workspace: RestaurantWorkspace;
  clientOutlets: RestaurantWorkspace[];
  userRole: UserRole;
  onGoToBilling: () => void;
  onGoToExpenses?: () => void;
  onGoToCredit?: () => void;
}

function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

export function DashboardView({
  workspace,
  clientOutlets,
  userRole,
  onGoToBilling,
  onGoToExpenses,
  onGoToCredit,
}: DashboardViewProps) {
  const cutoffHour = workspace.restaurant.businessDayCutoffHour ?? 5;
  const initialWindow = getBusinessDayWindow(new Date(), cutoffHour);

  const [fromDate, setFromDate] = useState(initialWindow.fromDate);
  const [fromTime, setFromTime] = useState(initialWindow.fromTime);
  const [toDate, setToDate] = useState(initialWindow.toDate);
  const [toTime, setToTime] = useState(initialWindow.toTime);
  const [outletScope, setOutletScope] = useState<string>(workspace.restaurant.slug);

  const canViewAllOutlets =
    (userRole === "OWNER" || userRole === "SUPER_ADMIN") && clientOutlets.length > 1;

  const fmt = (n: number) => formatCurrency(n, workspace.restaurant.taxProfile.currency);

  const scopedOutlets = useMemo(() => {
    if (outletScope === "ALL_CLIENT_OUTLETS" && canViewAllOutlets) {
      return clientOutlets;
    }
    const found = clientOutlets.find((o) => o.restaurant.slug === outletScope);
    return found ? [found] : [workspace];
  }, [outletScope, canViewAllOutlets, clientOutlets, workspace]);

  const filteredBills: ExtendedBill[] = useMemo(() => {
    const all = scopedOutlets.flatMap((o) => o.bills);
    return all.filter((b) => isWithinDateTimeRange(b.issuedAt, fromDate, fromTime, toDate, toTime));
  }, [scopedOutlets, fromDate, fromTime, toDate, toTime]);

  const filteredSettlements: CreditSettlement[] = useMemo(() => {
    const all = scopedOutlets.flatMap((o) => o.creditSettlements);
    return all.filter((s) => isWithinDateTimeRange(s.paidAt, fromDate, fromTime, toDate, toTime));
  }, [scopedOutlets, fromDate, fromTime, toDate, toTime]);

  const filteredExpenses: DailyExpense[] = useMemo(() => {
    const all = scopedOutlets.flatMap((o) => o.expenses);
    return all.filter((e) => isWithinDateTimeRange(e.expenseAt, fromDate, fromTime, toDate, toTime));
  }, [scopedOutlets, fromDate, fromTime, toDate, toTime]);

  const allCustomExpenseCategories = useMemo(
    () => scopedOutlets.flatMap((o) => o.customExpenseCategories ?? []),
    [scopedOutlets],
  );

  const stationNameMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const o of scopedOutlets) {
      for (const s of o.stations ?? []) {
        if (!map.has(s.code)) map.set(s.code, s.name);
      }
    }
    return map;
  }, [scopedOutlets]);

  const counterNameMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const o of scopedOutlets) {
      for (const c of o.counters ?? []) {
        if (!map.has(c.code)) map.set(c.code, c.name);
      }
    }
    return map;
  }, [scopedOutlets]);

  const report = useMemo(
    () => generateZReport(filteredBills, filteredSettlements),
    [filteredBills, filteredSettlements],
  );
  const expenseReport = useMemo(() => generateExpenseReport(filteredExpenses), [filteredExpenses]);

  // Total outstanding credit across all time for the scoped outlets
  const totalOutstandingCredit = useMemo(() => {
    let creditBilled = 0;
    let creditPaid = 0;
    for (const o of scopedOutlets) {
      const activeBillIds = new Set<string>();
      for (const b of o.bills) {
        if (b.status === "VOIDED") continue;
        activeBillIds.add(b.id);
        for (const p of b.payments) {
          if (p.method === "CREDIT_TAB") creditBilled += p.amount;
        }
      }
      for (const s of o.creditSettlements) {
        if (activeBillIds.has(s.billId)) creditPaid += s.amount;
      }
    }
    return round2(Math.max(0, creditBilled - creditPaid));
  }, [scopedOutlets]);

  const netProfitOrLoss = round2(report.grandTotalCollected - expenseReport.totalExpenses);

  const activeKds = scopedOutlets.reduce(
    (sum, o) => sum + o.kdsTickets.filter((k) => k.status !== "BUMPED").length,
    0,
  );
  const pricedBills = report.totalBills - report.aggregatorOrders;
  const avgBill = pricedBills > 0 ? round2(report.grandTotalCollected / pricedBills) : 0;
  // Money that actually came in: today's sales minus credit given, plus old credit paid back
  const salesPaidNow = round2(
    report.paymentBreakdown.CASH + report.paymentBreakdown.UPI + report.paymentBreakdown.CARD,
  );
  const moneyReceived = round2(salesPaidNow + report.creditRecoveriesTotal);

  const channelTotals = useMemo(() => {
    const map: Record<string, { count: number; total: number }> = {
      DINE_IN: { count: 0, total: 0 },
      TAKEAWAY: { count: 0, total: 0 },
      DELIVERY: { count: 0, total: 0 },
      SWIGGY: { count: 0, total: 0 },
      ZOMATO: { count: 0, total: 0 },
    };
    for (const b of filteredBills) {
      if (b.status === "VOIDED") continue;
      const entry = map[b.channel] ?? { count: 0, total: 0 };
      entry.count += 1;
      entry.total += b.calculation.grandTotal;
      map[b.channel] = entry;
    }
    // Accepted UrbanPiper orders, unless someone also typed the same order in by hand
    const typedIn = new Set(filteredBills.map((b) => b.externalOrderId).filter(Boolean));
    for (const o of scopedOutlets.flatMap((w) => w.liveOrders ?? [])) {
      if (o.status === "RELAYED" || o.status === "REJECTED" || o.id.startsWith("sim-")) continue;
      if (!map[o.channel] || typedIn.has(o.externalOrderId)) continue;
      if (isWithinDateTimeRange(o.receivedAt, fromDate, fromTime, toDate, toTime)) map[o.channel].count += 1;
    }
    return map;
  }, [filteredBills, scopedOutlets, fromDate, fromTime, toDate, toTime]);
  const onlineOrders = channelTotals.SWIGGY.count + channelTotals.ZOMATO.count;

  function applyPreset(preset: "CURRENT_DAY" | "PREV_DAY" | "LAST_7" | "ALL") {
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
          <h2 style={{ margin: 0, fontSize: 20 }}>Sales &amp; Operations Dashboard</h2>
          <div style={{ fontSize: 12, color: "var(--muted)" }}>
            Business Day Cutoff: <strong>{String(cutoffHour).padStart(2, "0")}:00 AM</strong> to Next Day{" "}
            <strong>{String(cutoffHour).padStart(2, "0")}:00 AM</strong> (editable in Settings)
          </div>
        </div>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          {onGoToExpenses && (
            <button className="btn" onClick={onGoToExpenses}>
              + Daily Expense
            </button>
          )}
          {onGoToCredit && (
            <button className="btn" onClick={onGoToCredit}>
              Credit Ledger
            </button>
          )}
          <button className="btn btn-primary" onClick={onGoToBilling}>
            + New Order / Billing
          </button>
        </div>
      </div>

      {/* Date + Time + Multi-Outlet Filter Bar */}
      <div className="panel" style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "end", justifyContent: "space-between" }}>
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
          {canViewAllOutlets && (
            <div className="field">
              <label>Outlet Scope</label>
              <select
                className="select"
                value={outletScope}
                onChange={(e) => setOutletScope(e.target.value)}
              >
                <option value="ALL_CLIENT_OUTLETS">
                  All Outlets of {workspace.restaurant.customerName} ({clientOutlets.length})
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
          <button className="btn btn-sm" onClick={() => applyPreset("ALL")}>All Time</button>
        </div>
      </div>

      <div className="kpi-grid">
        <div className="kpi-card">
          <div className="kpi-label">Total Sales (Selected Window)</div>
          <div className="kpi-value" style={{ color: "var(--success)" }}>
            {fmt(report.grandTotalCollected)}
          </div>
          <div style={{ fontSize: 11, color: "var(--muted)" }}>
            {pricedBills} bills (avg {fmt(avgBill)}), credit bills included
          </div>
        </div>

        <div className="kpi-card">
          <div className="kpi-label">Money Received (Window)</div>
          <div className="kpi-value">{fmt(moneyReceived)}</div>
          <div style={{ fontSize: 11, color: "var(--muted)" }}>
            {fmt(salesPaidNow)} from sales + {fmt(report.creditRecoveriesTotal)} old credit paid
          </div>
        </div>

        <div className="kpi-card">
          <div className="kpi-label">Swiggy / Zomato Orders</div>
          <div className="kpi-value">{onlineOrders}</div>
          <div style={{ fontSize: 11, color: "var(--muted)" }}>
            Swiggy {channelTotals.SWIGGY.count}, Zomato {channelTotals.ZOMATO.count}
          </div>
        </div>

        <div className="kpi-card">
          <div className="kpi-label">GST Payable</div>
          <div className="kpi-value">{fmt(report.totalTaxCollected)}</div>
          <div style={{ fontSize: 11, color: "var(--muted)" }}>
            On {fmt(report.gstTaxableSales)}. MRP / no GST: {fmt(report.nonGstSales)}
          </div>
        </div>

        <div className="kpi-card">
          <div className="kpi-label">Daily Expenses (Window)</div>
          <div className="kpi-value" style={{ color: "var(--danger)" }}>
            {fmt(expenseReport.totalExpenses)}
          </div>
          <div style={{ fontSize: 11, color: "var(--muted)" }}>
            {expenseReport.expenseCount} expense entries
          </div>
        </div>

        <div className="kpi-card">
          <div className="kpi-label">Net (Sales − Expenses)</div>
          <div
            className="kpi-value"
            style={{ color: netProfitOrLoss >= 0 ? "var(--success)" : "var(--danger)" }}
          >
            {fmt(netProfitOrLoss)}
          </div>
          <div style={{ fontSize: 11, color: "var(--muted)" }}>
            Before paying GST
          </div>
        </div>

        <div className="kpi-card">
          <div className="kpi-label">Credit Recovered (Window)</div>
          <div className="kpi-value" style={{ color: "var(--primary)" }}>
            {fmt(report.creditRecoveriesTotal)}
          </div>
          <div style={{ fontSize: 11, color: "var(--muted)" }}>
            Total Outstanding Credit: <strong style={{ color: totalOutstandingCredit > 0 ? "var(--danger)" : "var(--text)" }}>{fmt(totalOutstandingCredit)}</strong>
          </div>
        </div>

        {scopedOutlets.some((o) => o.restaurant.kdsEnabled) && (
          <div className="kpi-card">
            <div className="kpi-label">Active Kitchen KOTs</div>
            <div className="kpi-value" style={{ color: activeKds > 0 ? "var(--warn)" : "var(--text)" }}>
              {activeKds}
            </div>
          </div>
        )}
      </div>

      {canViewAllOutlets && outletScope === "ALL_CLIENT_OUTLETS" && (
        <div className="panel">
          <h3 style={{ margin: "0 0 10px", fontSize: 15 }}>Per-Outlet Breakdown ({workspace.restaurant.customerName})</h3>
          <table>
            <thead>
              <tr>
                <th>Outlet</th>
                <th>GSTIN</th>
                <th>Bills</th>
                <th>Sales Total</th>
                <th>Expenses</th>
                <th>Net</th>
              </tr>
            </thead>
            <tbody>
              {clientOutlets.map((o) => {
                const oBills = o.bills.filter((b) =>
                  isWithinDateTimeRange(b.issuedAt, fromDate, fromTime, toDate, toTime),
                );
                const oSettlements = o.creditSettlements.filter((s) =>
                  isWithinDateTimeRange(s.paidAt, fromDate, fromTime, toDate, toTime),
                );
                const oExpenses = o.expenses.filter((e) =>
                  isWithinDateTimeRange(e.expenseAt, fromDate, fromTime, toDate, toTime),
                );
                const oRep = generateZReport(oBills, oSettlements);
                const oExpRep = generateExpenseReport(oExpenses);
                const oNet = round2(oRep.grandTotalCollected - oExpRep.totalExpenses);
                return (
                  <tr key={o.restaurant.slug}>
                    <td><strong>{o.restaurant.name}</strong></td>
                    <td>{o.restaurant.gstin || "—"}</td>
                    <td>{oRep.totalBills}</td>
                    <td style={{ color: "var(--success)" }}><strong>{fmt(oRep.grandTotalCollected)}</strong></td>
                    <td style={{ color: "var(--danger)" }}>{fmt(oExpRep.totalExpenses)}</td>
                    <td><strong>{fmt(oNet)}</strong></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      <div className="form-grid">
        <div className="panel">
          <h3 style={{ margin: "0 0 10px", fontSize: 15 }}>Money Received</h3>
          <table>
            <thead>
              <tr>
                <th>Mode</th>
                <th>From Sales</th>
                <th>Old Credit Paid</th>
                <th>Received</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td><strong>Cash</strong></td>
                <td>{fmt(report.paymentBreakdown.CASH)}</td>
                <td>{fmt(report.creditRecoveriesByMode.CASH)}</td>
                <td><strong>{fmt(round2(report.paymentBreakdown.CASH + report.creditRecoveriesByMode.CASH))}</strong></td>
              </tr>
              <tr>
                <td><strong>UPI</strong></td>
                <td>{fmt(report.paymentBreakdown.UPI)}</td>
                <td>{fmt(report.creditRecoveriesByMode.UPI)}</td>
                <td><strong>{fmt(round2(report.paymentBreakdown.UPI + report.creditRecoveriesByMode.UPI))}</strong></td>
              </tr>
              <tr>
                <td><strong>Card</strong></td>
                <td>{fmt(report.paymentBreakdown.CARD)}</td>
                <td>{fmt(report.creditRecoveriesByMode.CARD)}</td>
                <td><strong>{fmt(round2(report.paymentBreakdown.CARD + report.creditRecoveriesByMode.CARD))}</strong></td>
              </tr>
              <tr>
                <td><strong>Total</strong></td>
                <td><strong>{fmt(salesPaidNow)}</strong></td>
                <td><strong>{fmt(report.creditRecoveriesTotal)}</strong></td>
                <td><strong>{fmt(moneyReceived)}</strong></td>
              </tr>
            </tbody>
          </table>
          <p style={{ margin: "10px 0 0", fontSize: 12, color: "var(--muted)" }}>
            Sold on credit in this window: <strong>{fmt(report.paymentBreakdown.CREDIT_TAB)}</strong>. It counts as a
            sale on the bill date. When the customer pays later it shows under Old Credit Paid and is not added to
            sales again.
          </p>
        </div>

        <div className="panel">
          <h3 style={{ margin: "0 0 10px", fontSize: 15 }}>UPI Account-Wise Collections</h3>
          {report.upiAccountBreakdown.length === 0 ? (
            <p style={{ color: "var(--muted)", margin: 0, fontSize: 13 }}>
              No UPI payments recorded in this window.
            </p>
          ) : (
            <table>
              <thead>
                <tr>
                  <th>Alias / Provider</th>
                  <th>UPI ID / Bank</th>
                  <th>Txns</th>
                  <th>Amount</th>
                </tr>
              </thead>
              <tbody>
                {report.upiAccountBreakdown.map((u) => (
                  <tr key={u.upiAccountId}>
                    <td>
                      <strong>{u.alias}</strong>
                      <div style={{ fontSize: 11, color: "var(--muted)" }}>{u.provider}</div>
                    </td>
                    <td>
                      <code>{u.upiId}</code>
                      {u.bankName && u.bankName !== "—" && (
                        <div style={{ fontSize: 11, color: "var(--muted)" }}>{u.bankName}</div>
                      )}
                    </td>
                    <td>{u.count}</td>
                    <td><strong>{fmt(u.amount)}</strong></td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>

      <div className="form-grid">
        <div className="panel">
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 10 }}>
            <h3 style={{ margin: 0, fontSize: 15 }}>Daily Expenses by Category</h3>
            {onGoToExpenses && (
              <button className="btn btn-sm" onClick={onGoToExpenses}>
                Full Expense Report
              </button>
            )}
          </div>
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
                  <th>Amount</th>
                </tr>
              </thead>
              <tbody>
                {expenseReport.byCategory.slice(0, 8).map((row) => (
                  <tr key={row.category}>
                    <td>
                      <strong>{getExpenseCategoryLabel(row.category, allCustomExpenseCategories)}</strong>
                    </td>
                    <td>{row.count}</td>
                    <td style={{ color: "var(--danger)", fontWeight: 600 }}>{fmt(row.amount)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>

        <div className="panel">
          <h3 style={{ margin: "0 0 10px", fontSize: 15 }}>Sales by Counter / Kitchen Station</h3>
          {report.stationSalesBreakdown.length === 0 ? (
            <p style={{ color: "var(--muted)", margin: 0, fontSize: 13 }}>
              No counter sales recorded in this window.
            </p>
          ) : (
            <table>
              <thead>
                <tr>
                  <th>Food Counter / Station</th>
                  <th>Items Sold</th>
                  <th>Total Sales</th>
                </tr>
              </thead>
              <tbody>
                {report.stationSalesBreakdown.map((st) => (
                  <tr key={st.station}>
                    <td>
                      <strong>{stationNameMap.get(st.station) ?? st.station}</strong>{" "}
                      <span style={{ fontSize: 11, color: "var(--muted)" }}>({st.station})</span>
                    </td>
                    <td>{st.itemQty}</td>
                    <td><strong>{fmt(st.revenue)}</strong></td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}

          {report.counterSalesBreakdown.length > 0 && (
            <div style={{ marginTop: 14, borderTop: "1px solid var(--border)", paddingTop: 10 }}>
              <div style={{ fontSize: 12, fontWeight: 700, color: "var(--text-secondary)", marginBottom: 6 }}>
                By Billing Counter
              </div>
              <table>
                <thead>
                  <tr>
                    <th>Billing Counter</th>
                    <th>Bills</th>
                    <th>Total</th>
                  </tr>
                </thead>
                <tbody>
                  {report.counterSalesBreakdown.map((c) => (
                    <tr key={c.counterId}>
                      <td>
                        <strong>{counterNameMap.get(c.counterId) ?? c.counterId}</strong> ({c.counterId})
                      </td>
                      <td>{c.billCount}</td>
                      <td><strong>{fmt(c.revenue)}</strong></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <div className="panel">
          <h3 style={{ margin: "0 0 10px", fontSize: 15 }}>Sales by Channel</h3>
          <table>
            <thead>
              <tr>
                <th>Channel</th>
                <th>Bills</th>
                <th>Total</th>
              </tr>
            </thead>
            <tbody>
              {Object.entries(channelTotals).map(([ch, val]) => (
                <tr key={ch}>
                  <td><strong>{ch.replace("_", " ")}</strong></td>
                  <td>{val.count}</td>
                  <td>{isAggregator(ch) ? "NA" : fmt(val.total)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="panel">
          <h3 style={{ margin: "0 0 10px", fontSize: 15 }}>Top Selling Items</h3>
          {report.topItems.length === 0 ? (
            <p style={{ color: "var(--muted)", margin: 0, fontSize: 13 }}>No sales recorded in this window.</p>
          ) : (
            <table>
              <thead>
                <tr>
                  <th>Item</th>
                  <th>Qty</th>
                  <th>Revenue</th>
                </tr>
              </thead>
              <tbody>
                {report.topItems.slice(0, 6).map((item) => (
                  <tr key={item.itemName}>
                    <td>{item.itemName}</td>
                    <td>{item.quantity}</td>
                    <td>{fmt(item.revenue)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </main>
  );
}
