import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  extractTenantSlugFromPath,
  formatCurrency,
  formatLocalDateTime,
  generateExpenseReport,
  generateZReport,
  getBusinessDayWindow,
  isWithinDateTimeRange,
  validateTenantSlug,
} from "@yam/domain-core";
import { askReason, billPage, describeItems } from "./billing";
import { printSlip, type PrintPage, type PrintSlip } from "./printing";
import { BillingView } from "./components/BillingView";
import { CreditLedgerView } from "./components/CreditLedgerView";
import { DashboardView } from "./components/DashboardView";
import { ExpensesView } from "./components/ExpensesView";
import { KdsView } from "./components/KdsView";
import { LiveOrdersView } from "./components/LiveOrdersView";
import { LoginScreen } from "./components/LoginScreen";
import { MenuManager } from "./components/MenuManager";
import { PrintWaitingNotice } from "./components/PrintWaitingNotice";
import { SettingsManager } from "./components/SettingsManager";
import { StaffManager } from "./components/StaffManager";
import { SuperAdminPortal } from "./components/SuperAdminPortal";
import { TablesSettings } from "./components/TablesSettings";
import { clearPlatform, loadPlatform, normalizeWorkspace, savePlatform } from "./storage";
import {
  deleteWorkspaceFromCloud,
  fetchPlatformFromCloud,
  fetchWorkspaceFromCloud,
  pushPlatformAdminToCloud,
  pushWorkspaceToCloud,
  type CloudSyncStatus,
} from "./cloudSync";
import {
  channelOrderKey,
  getCapabilities,
  isAggregator,
  isUrbanPiperConfigured,
  ROLE_MATRIX,
  type ExtendedBill,
  type PlatformState,
  type RestaurantWorkspace,
  type UserAccount,
} from "./types";

/**
 * Desktop (Tauri) build: the app is loaded from disk, so the URL path cannot carry the tenant.
 * The chosen restaurant is pinned in localStorage instead. Web build keeps /pos/<slug> routing.
 */
const IS_DESKTOP = import.meta.env.MODE === "desktop";
const DESKTOP_PIN_KEY = "yam_desktop_pinned_slug";

function getDesktopPinnedSlug(): string | null {
  try {
    const slug = window.localStorage.getItem(DESKTOP_PIN_KEY);
    return slug && validateTenantSlug(slug).valid ? slug : null;
  } catch {
    return null;
  }
}

function setDesktopPinnedSlug(slug: string): void {
  window.localStorage.setItem(DESKTOP_PIN_KEY, slug);
}

function clearDesktopPinnedSlug(): void {
  window.localStorage.removeItem(DESKTOP_PIN_KEY);
}

function getInitialTenantSlug(): string | null {
  return IS_DESKTOP ? getDesktopPinnedSlug() : extractTenantSlugFromPath(window.location.pathname);
}

type TabKey =
  | "dashboard"
  | "billing"
  | "live-orders"
  | "kds"
  | "menu"
  | "credit"
  | "expenses"
  | "staff"
  | "reports"
  | "settings";

type AuditFilter = "ALL" | "AUDIT" | "VOIDED" | "EDITED" | "CANCELLED";

export function App() {
  const [platform, setPlatform] = useState<PlatformState>(() => loadPlatform());
  const [activeSlug, setActiveSlug] = useState<string | null>(() => getInitialTenantSlug());
  const [desktopAdminUnlocked, setDesktopAdminUnlocked] = useState<boolean>(false);
  const [currentUser, setCurrentUser] = useState<UserAccount | null>(null);

  useEffect(() => {
    if (!IS_DESKTOP) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.ctrlKey && e.shiftKey && (e.key === "A" || e.key === "a")) {
        e.preventDefault();
        setDesktopAdminUnlocked(true);
        setActiveSlug(null);
        setCurrentUser(null);
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const [tab, setTab] = useState<TabKey>("dashboard");
  const [counterCode, setCounterCode] = useState<string>("C1");
  // Order to open when jumping to billing after an owner reopens a bill
  const [reopenedOrderKey, setReopenedOrderKey] = useState<string | null>(null);
  // Goes up with every click on Billing POS, which brings back the tables
  const [billingVisit, setBillingVisit] = useState(0);
  const [auditFilter, setAuditFilter] = useState<AuditFilter>("ALL");

  // Slips go straight to the printer. Only a device without one set up uses the browser's print window.
  const [browserPages, setBrowserPages] = useState<PrintPage[] | null>(null);
  useEffect(() => {
    if (!browserPages) return;
    const timer = window.setTimeout(() => window.print(), 100);
    return () => window.clearTimeout(timer);
  }, [browserPages]);

  function handlePrint(slip: PrintSlip) {
    void printSlip(slip, setBrowserPages);
  }

  // Reports Date + Time + Outlet filter (defaults to 05:00 AM -> next day 05:00 AM business day)
  const initialBizDay = getBusinessDayWindow(new Date(), 5);
  const [fromDate, setFromDate] = useState<string>(initialBizDay.fromDate);
  const [fromTime, setFromTime] = useState<string>(initialBizDay.fromTime);
  const [toDate, setToDate] = useState<string>(initialBizDay.toDate);
  const [toTime, setToTime] = useState<string>(initialBizDay.toTime);
  const [reportOutletScope, setReportOutletScope] = useState<string>("CURRENT");

  // Cloud SQLite Sync (active in web mode; desktop mode stays 100% local)
  const PENDING_SYNC_KEY = "yam_pos_pending_sync_v1";
  function loadPendingSync(): { admin: boolean; slugs: string[] } {
    try {
      const raw = window.localStorage.getItem(PENDING_SYNC_KEY);
      if (!raw) return { admin: false, slugs: [] };
      const parsed = JSON.parse(raw) as { admin?: boolean; slugs?: string[] };
      return {
        admin: Boolean(parsed.admin),
        slugs: Array.isArray(parsed.slugs) ? parsed.slugs : [],
      };
    } catch {
      return { admin: false, slugs: [] };
    }
  }
  function savePendingSync() {
    try {
      window.localStorage.setItem(
        PENDING_SYNC_KEY,
        JSON.stringify({
          admin: pendingAdminRef.current,
          slugs: Array.from(pendingSlugsRef.current),
        }),
      );
    } catch {
      // ignore storage quota errors
    }
  }

  const [syncStatus, setSyncStatus] = useState<CloudSyncStatus>(
    IS_DESKTOP ? "OFFLINE_DESKTOP" : "SYNCING",
  );
  const initialPending = useMemo(() => (IS_DESKTOP ? { admin: false, slugs: [] } : loadPendingSync()), []);
  const pendingSlugsRef = useRef<Set<string>>(new Set(initialPending.slugs));
  const pendingAdminRef = useRef<boolean>(initialPending.admin);
  const latestPlatformRef = useRef<PlatformState>(platform);
  latestPlatformRef.current = platform;
  // Goes up with every local change, so an older copy from the cloud never replaces it
  const editVersionRef = useRef(0);
  const flushingRef = useRef(false);

  /** One upload at a time; changes made during an upload go out right after it. */
  async function flushCloudQueue() {
    if (IS_DESKTOP || flushingRef.current) return;
    flushingRef.current = true;
    try {
      let version: number;
      let allOk: boolean;
      do {
        version = editVersionRef.current;
        allOk = await pushPending();
      } while (allOk && version !== editVersionRef.current);
    } finally {
      flushingRef.current = false;
    }
  }

  async function pushPending(): Promise<boolean> {
    setSyncStatus("SYNCING");
    let allOk = true;
    const latest = latestPlatformRef.current;

    if (pendingAdminRef.current) {
      const ok = await pushPlatformAdminToCloud(latest.platformAdmin);
      if (!ok) allOk = false;
      else if (latestPlatformRef.current.platformAdmin === latest.platformAdmin) pendingAdminRef.current = false;
    }

    for (const slug of Array.from(pendingSlugsRef.current)) {
      const ws = latest.restaurants[slug];
      const ok = ws ? await pushWorkspaceToCloud(slug, ws) : await deleteWorkspaceFromCloud(slug);
      if (!ok) allOk = false;
      else if (latestPlatformRef.current.restaurants[slug] === ws) pendingSlugsRef.current.delete(slug);
    }

    savePendingSync();
    setSyncStatus(allOk ? "SYNCED" : "OFFLINE_PENDING");
    return allOk;
  }

  // Initial cloud hydration + periodic live pull (for owner mobile / multi-device)
  useEffect(() => {
    if (IS_DESKTOP) return;
    let cancelled = false;

    async function pullFromCloud() {
      // Do not overwrite unsynced local offline edits
      if (pendingSlugsRef.current.size > 0 || pendingAdminRef.current) {
        await flushCloudQueue();
        return;
      }
      const version = editVersionRef.current;
      if (activeSlug) {
        const remote = await fetchWorkspaceFromCloud(activeSlug);
        if (cancelled || !remote) {
          if (!cancelled) setSyncStatus("OFFLINE_PENDING");
          return;
        }
        if (version !== editVersionRef.current) return;
        setPlatform((prev) => {
          const nextRestaurants = { ...prev.restaurants };
          if (remote.workspace) nextRestaurants[activeSlug] = normalizeWorkspace(remote.workspace);
          const next: PlatformState = {
            platformAdmin: remote.platformAdmin ?? prev.platformAdmin,
            restaurants: nextRestaurants,
          };
          savePlatform(next);
          return next;
        });
        setSyncStatus("SYNCED");
      } else {
        const remote = await fetchPlatformFromCloud();
        if (cancelled || !remote) {
          if (!cancelled) setSyncStatus("OFFLINE_PENDING");
          return;
        }
        if (version !== editVersionRef.current) return;
        setPlatform((prev) => {
          const next: PlatformState = {
            platformAdmin: remote.platformAdmin ?? prev.platformAdmin,
            restaurants:
              Object.keys(remote.restaurants).length > 0
                ? Object.fromEntries(
                    Object.entries(remote.restaurants).map(([slug, rw]) => [slug, normalizeWorkspace(rw)]),
                  )
                : prev.restaurants,
          };
          savePlatform(next);
          return next;
        });
        setSyncStatus("SYNCED");
      }
    }

    pullFromCloud();
    const timer = window.setInterval(pullFromCloud, 12000);
    const onOnline = () => {
      void flushCloudQueue();
    };
    window.addEventListener("online", onOnline);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      window.removeEventListener("online", onOnline);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeSlug]);

  function updatePlatform(updater: (prev: PlatformState) => PlatformState) {
    setPlatform((prev) => {
      const next = updater(prev);
      savePlatform(next);
      latestPlatformRef.current = next;
      editVersionRef.current += 1;

      if (!IS_DESKTOP) {
        if (next.platformAdmin !== prev.platformAdmin) {
          pendingAdminRef.current = true;
        }
        const allSlugs = new Set([
          ...Object.keys(prev.restaurants),
          ...Object.keys(next.restaurants),
        ]);
        for (const slug of allSlugs) {
          if (prev.restaurants[slug] !== next.restaurants[slug]) {
            pendingSlugsRef.current.add(slug);
          }
        }
        savePendingSync();
        void flushCloudQueue();
      }
      return next;
    });
  }

  function navigateToSuperAdmin() {
    if (IS_DESKTOP) {
      clearDesktopPinnedSlug();
    } else {
      window.history.pushState({}, "", "/pos/superadmin");
    }
    setActiveSlug(null);
    setCurrentUser(null);
    setReopenedOrderKey(null);
  }

  function navigateToRestaurant(slug: string, keepUser?: UserAccount | null) {
    if (IS_DESKTOP) {
      setDesktopPinnedSlug(slug);
      setDesktopAdminUnlocked(false);
    } else {
      window.history.pushState({}, "", `/pos/${slug}`);
    }
    setActiveSlug(slug);
    setReopenedOrderKey(null);
    setReportOutletScope("CURRENT");
    const target = platform.restaurants[slug];
    if (target) {
      const w = getBusinessDayWindow(new Date(), target.restaurant.businessDayCutoffHour ?? 5);
      setFromDate(w.fromDate);
      setFromTime(w.fromTime);
      setToDate(w.toDate);
      setToTime(w.toTime);
      setCounterCode(target.counters[0]?.code ?? "C1");
    }
    setCurrentUser(keepUser ?? null);
  }

  const workspace: RestaurantWorkspace | null = activeSlug
    ? platform.restaurants[activeSlug] ?? null
    : null;

  // Outlets belonging to the same client (for Owner & Super-Admin switcher and multi-outlet reporting)
  const clientOutlets: RestaurantWorkspace[] = useMemo(() => {
    if (!workspace) return [];
    const custKey = workspace.restaurant.customerName.trim().toLowerCase();
    return Object.values(platform.restaurants).filter(
      (r) => r.restaurant.customerName.trim().toLowerCase() === custKey,
    );
  }, [platform.restaurants, workspace]);

  function updateWorkspace(updater: (prev: RestaurantWorkspace) => RestaurantWorkspace) {
    if (!activeSlug) return;
    updatePlatform((prev) => {
      const current = prev.restaurants[activeSlug];
      if (!current) return prev;
      return {
        ...prev,
        restaurants: {
          ...prev.restaurants,
          [activeSlug]: updater(current),
        },
      };
    });
  }

  const canViewAllOutlets =
    currentUser && (currentUser.role === "OWNER" || currentUser.role === "SUPER_ADMIN") && clientOutlets.length > 1;

  const filteredReportBills: ExtendedBill[] = useMemo(() => {
    if (!workspace) return [];
    const sourceBills =
      canViewAllOutlets && reportOutletScope === "ALL_CLIENT_OUTLETS"
        ? clientOutlets.flatMap((o) => o.bills)
        : workspace.bills;
    return sourceBills.filter((b) =>
      isWithinDateTimeRange(b.issuedAt, fromDate, fromTime, toDate, toTime),
    );
  }, [workspace, canViewAllOutlets, reportOutletScope, clientOutlets, fromDate, fromTime, toDate, toTime]);

  const filteredReportSettlements = useMemo(() => {
    if (!workspace) return [];
    const source =
      canViewAllOutlets && reportOutletScope === "ALL_CLIENT_OUTLETS"
        ? clientOutlets.flatMap((o) => o.creditSettlements)
        : workspace.creditSettlements;
    return source.filter((s) =>
      isWithinDateTimeRange(s.paidAt, fromDate, fromTime, toDate, toTime),
    );
  }, [workspace, canViewAllOutlets, reportOutletScope, clientOutlets, fromDate, fromTime, toDate, toTime]);

  const filteredReportExpenses = useMemo(() => {
    if (!workspace) return [];
    const source =
      canViewAllOutlets && reportOutletScope === "ALL_CLIENT_OUTLETS"
        ? clientOutlets.flatMap((o) => o.expenses)
        : workspace.expenses;
    return source.filter((e) =>
      isWithinDateTimeRange(e.expenseAt, fromDate, fromTime, toDate, toTime),
    );
  }, [workspace, canViewAllOutlets, reportOutletScope, clientOutlets, fromDate, fromTime, toDate, toTime]);

  // Bills reopened for a change and not settled again yet are missing from the list above
  const openEditedBills: ExtendedBill[] = useMemo(() => {
    if (!workspace) return [];
    const outlets = canViewAllOutlets && reportOutletScope === "ALL_CLIENT_OUTLETS" ? clientOutlets : [workspace];
    return outlets
      .flatMap((o) => Object.values(o.tableOrders))
      .flatMap((o) => (o.pendingBill?.editLog?.length ? [o.pendingBill] : []))
      .filter((b) => isWithinDateTimeRange(b.issuedAt, fromDate, fromTime, toDate, toTime));
  }, [workspace, canViewAllOutlets, reportOutletScope, clientOutlets, fromDate, fromTime, toDate, toTime]);

  const filteredCancelledOrders = useMemo(() => {
    if (!workspace) return [];
    const source =
      canViewAllOutlets && reportOutletScope === "ALL_CLIENT_OUTLETS"
        ? clientOutlets.flatMap((o) => o.cancelledOrders)
        : workspace.cancelledOrders;
    return source.filter((c) => isWithinDateTimeRange(c.at, fromDate, fromTime, toDate, toTime));
  }, [workspace, canViewAllOutlets, reportOutletScope, clientOutlets, fromDate, fromTime, toDate, toTime]);

  const isVoided = (b: ExtendedBill) => b.status === "VOIDED";
  const isEdited = (b: ExtendedBill) => Boolean(b.editLog?.length);
  const auditCounts = {
    VOIDED: filteredReportBills.filter(isVoided).length,
    EDITED: filteredReportBills.filter(isEdited).length + openEditedBills.length,
    CANCELLED: filteredCancelledOrders.length,
  };
  const shownBills: ExtendedBill[] =
    auditFilter === "ALL"
      ? filteredReportBills
      : auditFilter === "VOIDED"
        ? filteredReportBills.filter(isVoided)
        : auditFilter === "EDITED"
          ? [...openEditedBills, ...filteredReportBills.filter(isEdited)]
          : auditFilter === "AUDIT"
            ? [...openEditedBills, ...filteredReportBills.filter((b) => isVoided(b) || isEdited(b))]
            : [];

  const zReport = useMemo(
    () => generateZReport(filteredReportBills, filteredReportSettlements),
    [filteredReportBills, filteredReportSettlements],
  );
  const reportExpensesSummary = useMemo(
    () => generateExpenseReport(filteredReportExpenses),
    [filteredReportExpenses],
  );

  // Route 1: Platform Owner (Super-Admin) Portal at "/" or "/super-admin"
  // In desktop mode, Super-Admin is hidden behind Ctrl+Shift+A so customers never see it.
  if (!activeSlug) {
    if (IS_DESKTOP && !desktopAdminUnlocked) {
      return (
        <div className="auth-page restaurant-bg">
          <div className="auth-card narrow login-elevated" style={{ textAlign: "center" }}>
            <span className="brand-pill">ALIYAM POS</span>
            <h2 style={{ margin: "14px 0 6px" }}>Terminal Not Configured</h2>
            <p style={{ color: "var(--muted)", fontSize: 13 }}>
              This billing terminal has not been linked to a restaurant yet. Please contact ALIYAM Tech support to
              complete setup.
            </p>
          </div>
        </div>
      );
    }
    return (
      <SuperAdminPortal
        platform={platform}
        syncStatus={syncStatus}
        onUpdatePlatform={updatePlatform}
        onOpenRestaurant={(s) => navigateToRestaurant(s)}
        onResetAll={() => {
          clearPlatform();
          setPlatform({ platformAdmin: null, restaurants: {} });
        }}
      />
    );
  }

  if (!workspace) {
    return (
      <div className="auth-page">
        <div className="auth-card narrow" style={{ textAlign: "center" }}>
          <span className="brand-pill">ALIYAM POS</span>
          <h2 style={{ margin: "14px 0 6px" }}>Restaurant Not Found</h2>
          <p style={{ color: "var(--muted)", fontSize: 13 }}>
            No restaurant is provisioned at <code>/pos/{activeSlug}</code> yet.
          </p>
          <button className="btn btn-primary" onClick={navigateToSuperAdmin}>
            Go to Super-Admin Console
          </button>
        </div>
      </div>
    );
  }

  // Route 2: Restaurant Login
  if (!currentUser) {
    return (
      <LoginScreen
        workspace={workspace}
        platformAdmin={platform.platformAdmin}
        onLogin={(user) => {
          setCurrentUser(user);
          setCounterCode(workspace.counters[0]?.code ?? "C1");
          const w = getBusinessDayWindow(new Date(), workspace.restaurant.businessDayCutoffHour ?? 5);
          setFromDate(w.fromDate);
          setFromTime(w.fromTime);
          setToDate(w.toDate);
          setToTime(w.toTime);
          const caps = getCapabilities(workspace, user.role);
          setAuditFilter("ALL");
          if (caps.canViewDashboard) setTab("dashboard");
          else if (caps.canBill) setTab("billing");
          else if (caps.canUseKds) setTab("kds");
          else setTab("reports");
        }}
      />
    );
  }

  const caps = getCapabilities(workspace, currentUser.role);
  const cutoffHour = workspace.restaurant.businessDayCutoffHour ?? 5;
  const fmt = (n: number) => formatCurrency(n, workspace.restaurant.taxProfile.currency);
  const activeKdsCount = workspace.kdsTickets.filter((k) => k.status !== "BUMPED").length;
  const pendingCreditCount = workspace.bills.filter((b) => {
    if (b.status !== "FINALIZED") return false;
    const creditTotal = b.payments
      .filter((p) => p.method === "CREDIT_TAB")
      .reduce((s, p) => s + p.amount, 0);
    if (creditTotal <= 0) return false;
    const paid = workspace.creditSettlements
      .filter((cs) => cs.billId === b.id)
      .reduce((s, cs) => s + cs.amount, 0);
    return creditTotal - paid > 0.01;
  }).length;

  const pendingLiveOrdersCount = (workspace.liveOrders ?? []).filter(
    (o) => o.status === "RELAYED",
  ).length;
  const visibleTabs: Array<{ key: TabKey; label: string }> = [
    ...(caps.canViewDashboard ? [{ key: "dashboard" as const, label: "Dashboard" }] : []),
    ...(caps.canBill ? [{ key: "billing" as const, label: "Billing POS" }] : []),
    ...(caps.canBill && isUrbanPiperConfigured(workspace.restaurant)
      ? [
          {
            key: "live-orders" as const,
            label: `Live Orders${pendingLiveOrdersCount > 0 ? ` (${pendingLiveOrdersCount} New)` : ""}`,
          },
        ]
      : []),
    ...(caps.canUseKds && workspace.restaurant.kdsEnabled ? [{ key: "kds" as const, label: `Kitchen KDS${activeKdsCount > 0 ? ` (${activeKdsCount})` : ""}` }] : []),
    ...(caps.canManageMenu ? [{ key: "menu" as const, label: "Menu & Prices" }] : []),
    ...(caps.canManageCredit ? [{ key: "credit" as const, label: `Credit Ledger${pendingCreditCount > 0 ? ` (${pendingCreditCount})` : ""}` }] : []),
    ...(caps.canManageExpenses ? [{ key: "expenses" as const, label: "Expenses" }] : []),
    ...(caps.canManageStaff ? [{ key: "staff" as const, label: "Staff & Roles" }] : []),
    ...(caps.canViewReports ? [{ key: "reports" as const, label: "Reports & Bills" }] : []),
    ...(caps.canManageSettings
      ? [{ key: "settings" as const, label: "Settings" }]
      : caps.canManageTables
        ? [{ key: "settings" as const, label: "Tables" }]
        : []),
  ];

  function applyReportPreset(preset: "CURRENT_DAY" | "PREV_DAY" | "LAST_7" | "ALL") {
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

  function handleVoidBill(billId: string) {
    if (!caps.canVoidBill || !currentUser || !workspace) return;
    if (workspace.creditSettlements.some((cs) => cs.billId === billId)) {
      alert("Part of this credit bill has already been paid, so it cannot be voided.");
      return;
    }
    const reason = askReason("Reason for voiding this bill (the bill is kept as VOIDED):");
    if (!reason) return;
    updateWorkspace((prev) => ({
      ...prev,
      bills: prev.bills.map((b) =>
        b.id === billId
          ? {
              ...b,
              status: "VOIDED",
              voidReason: reason,
              voidedBy: currentUser.fullName,
              voidedAt: new Date().toISOString(),
            }
          : b,
      ),
    }));
  }

  /** Puts a finalized bill back on the billing screen under the same bill number. */
  function handleEditBill(bill: ExtendedBill) {
    if (!caps.canVoidBill || !currentUser || !workspace || !bill.orderItems) return;
    if (workspace.creditSettlements.some((cs) => cs.billId === bill.id)) {
      alert("Part of this credit bill has already been paid, so it cannot be edited.");
      return;
    }
    const area = workspace.areas.find(
      (a) => bill.orderKey?.startsWith(`TBL::${a.id}::`) && a.tables.some((t) => t.code === bill.tableCode),
    );
    if (bill.channel === "DINE_IN" && !area) {
      alert("The table of this bill no longer exists. Void the bill instead.");
      return;
    }
    const key =
      bill.channel === "DINE_IN" || bill.channel === "COUNTER_TOKEN"
        ? bill.orderKey!
        : channelOrderKey(bill.channel);
    if (workspace.tableOrders[key]) {
      alert(`Table ${bill.tableCode} has a running order. Settle it before editing this bill.`);
      return;
    }
    const reason = askReason(
      `Edit bill ${bill.billNumber}? It leaves the sales total until you settle it again. Reason for the change:`,
    );
    if (!reason) return;
    updateWorkspace((prev) => ({
      ...prev,
      bills: prev.bills.filter((b) => b.id !== bill.id),
      tableOrders: {
        ...prev.tableOrders,
        [key]: {
          channel: bill.channel === "COUNTER_TOKEN" ? "TAKEAWAY" : bill.channel,
          tableCode: bill.tableCode,
          areaId: area?.id,
          areaName: bill.areaName,
          externalOrderId: bill.externalOrderId,
          delivery: bill.delivery,
          items: bill.orderItems ?? [],
          billDiscount: bill.billDiscount ?? 0,
          status: "KOT_PRINTED",
          openedAt: bill.issuedAt,
          reopened: true,
          pendingBill: {
            ...bill,
            editLog: [
              ...(bill.editLog ?? []),
              {
                at: new Date().toISOString(),
                by: currentUser.fullName,
                previousTotal: bill.calculation.grandTotal,
                reason,
                previousItems: describeItems(bill.orderItems ?? []),
              },
            ],
          },
        },
      },
    }));
    setReopenedOrderKey(key);
    setTab("billing");
  }

  function handleReprintBill(bill: ExtendedBill) {
    if (!caps.canPrintBill || !workspace) return;
    handlePrint({ title: `Bill ${bill.billNumber}`, pages: [billPage(workspace, bill)] });
  }

  function handleSuperAdminHardPurge(mode: "SINGLE" | "ALL", billId?: string) {
    if (!caps.canHardPurge || !workspace) return;
    if (mode === "ALL") {
      const typed = window.prompt(
        `PERMANENT HARD PURGE (NO TRACE): Type "${workspace.restaurant.slug}" to permanently delete ALL ${workspace.bills.length} bills.`,
      );
      if (typed !== workspace.restaurant.slug) return;
      // Payments received against purged credit bills go too, or reports would still show them
      updateWorkspace((prev) => ({ ...prev, bills: [], creditSettlements: [], cancelledOrders: [] }));
      return;
    }
    if (billId && window.confirm("PERMANENT HARD PURGE: Delete this bill permanently with no trace?")) {
      updateWorkspace((prev) => ({
        ...prev,
        bills: prev.bills.filter((b) => b.id !== billId),
        creditSettlements: prev.creditSettlements.filter((cs) => cs.billId !== billId),
      }));
    }
  }

  return (
    <div className="app-root">
      <header className="topbar">
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <span className="brand-pill">ALIYAM POS</span>
          {canViewAllOutlets ? (
            <select
              className="select"
              style={{ width: "auto", fontWeight: 700 }}
              value={workspace.restaurant.slug}
              onChange={(e) => navigateToRestaurant(e.target.value, currentUser)}
            >
              {clientOutlets.map((o) => (
                <option key={o.restaurant.slug} value={o.restaurant.slug}>
                  {o.restaurant.name} ({o.restaurant.city})
                </option>
              ))}
            </select>
          ) : (
            <div>
              <strong style={{ fontSize: 15 }}>{workspace.restaurant.name}</strong>{" "}
              <span style={{ color: "var(--muted)", fontSize: 12 }}>/pos/{workspace.restaurant.slug}</span>
            </div>
          )}
        </div>

        <nav className="nav-tabs">
          {visibleTabs.map((t) => (
            <button
              key={t.key}
              className={`btn btn-sm ${tab === t.key ? "btn-active" : ""}`}
              onClick={() => {
                setReopenedOrderKey(null);
                setBillingVisit((n) => n + 1);
                setTab(t.key);
              }}
            >
              {t.label}
            </button>
          ))}
        </nav>

        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          {!IS_DESKTOP && (
            <span
              className="badge"
              style={{
                background: syncStatus === "SYNCED" ? "#ecfdf5" : syncStatus === "OFFLINE_PENDING" ? "#fef3c7" : "#eff6ff",
                color: syncStatus === "SYNCED" ? "#047857" : syncStatus === "OFFLINE_PENDING" ? "#b45309" : "#1d4ed8",
              }}
              title="Multi-device cloud sync status"
            >
              {syncStatus === "SYNCED"
                ? "Cloud Synced"
                : syncStatus === "OFFLINE_PENDING"
                  ? "Offline (Saved Locally)"
                  : "Syncing..."}
            </span>
          )}
          {currentUser.role === "SUPER_ADMIN" && (
            <button className="btn btn-sm" onClick={navigateToSuperAdmin}>
              All Clients
            </button>
          )}
          <select
            className="select"
            style={{ width: "auto" }}
            value={counterCode}
            onChange={(e) => setCounterCode(e.target.value)}
          >
            {workspace.counters.map((c) => (
              <option key={c.code} value={c.code}>
                {c.name} ({c.code})
              </option>
            ))}
          </select>
          <span className="badge badge-role">
            {currentUser.fullName} • {ROLE_MATRIX[currentUser.role].label}
          </span>
          <button
            className="btn btn-sm"
            onClick={() => {
              setCurrentUser(null);
              setReopenedOrderKey(null);
            }}
          >
            Sign Out
          </button>
        </div>
      </header>

      {tab === "dashboard" && caps.canViewDashboard && (
        <DashboardView
          workspace={workspace}
          clientOutlets={clientOutlets}
          userRole={currentUser.role}
          onGoToBilling={() => setTab("billing")}
          onGoToExpenses={caps.canManageExpenses ? () => setTab("expenses") : undefined}
          onGoToCredit={caps.canManageCredit ? () => setTab("credit") : undefined}
        />
      )}

      {tab === "credit" && caps.canManageCredit && (
        <CreditLedgerView
          workspace={workspace}
          currentUser={currentUser}
          onUpdate={updateWorkspace}
        />
      )}

      {tab === "expenses" && caps.canManageExpenses && (
        <ExpensesView
          workspace={workspace}
          clientOutlets={clientOutlets}
          currentUser={currentUser}
          onUpdate={updateWorkspace}
        />
      )}

      {tab === "live-orders" && caps.canBill && isUrbanPiperConfigured(workspace.restaurant) && (
        <LiveOrdersView
          workspace={workspace}
          onUpdate={updateWorkspace}
          onPrintSlip={(title, pages) => handlePrint({ title, pages })}
        />
      )}

      {tab === "kds" && caps.canUseKds && workspace.restaurant.kdsEnabled && (
        <KdsView workspace={workspace} onUpdate={updateWorkspace} />
      )}

      {visibleTabs.length === 0 && (
        <main className="page-wrap">
          <div className="panel">The kitchen display is turned off for this restaurant. KOTs are printed instead.</div>
        </main>
      )}

      {tab === "billing" && caps.canBill && (
        <BillingView
          key={reopenedOrderKey ?? `floor-${billingVisit}`}
          workspace={workspace}
          currentUser={currentUser}
          caps={caps}
          counterCode={counterCode}
          initialOrderKey={reopenedOrderKey}
          onUpdate={updateWorkspace}
          onPrint={handlePrint}
        />
      )}

      {tab === "menu" && caps.canManageMenu && (
        <MenuManager workspace={workspace} onUpdate={updateWorkspace} />
      )}

      {tab === "staff" && caps.canManageStaff && (
        <StaffManager workspace={workspace} currentUser={currentUser} onUpdate={updateWorkspace} />
      )}

      {tab === "reports" && caps.canViewReports && (
        <main className="page-wrap" style={{ display: "grid", gap: 16 }}>
          {/* Date + Time + Outlet Filter Bar */}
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
                  <label>Outlet Filter</label>
                  <select
                    className="select"
                    value={reportOutletScope}
                    onChange={(e) => setReportOutletScope(e.target.value)}
                  >
                    <option value="CURRENT">{workspace.restaurant.name} Only</option>
                    <option value="ALL_CLIENT_OUTLETS">
                      All Outlets of {workspace.restaurant.customerName} ({clientOutlets.length})
                    </option>
                  </select>
                </div>
              )}
            </div>
            <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
              <button className="btn btn-sm" onClick={() => applyReportPreset("CURRENT_DAY")}>Current Business Day</button>
              <button className="btn btn-sm" onClick={() => applyReportPreset("PREV_DAY")}>Yesterday</button>
              <button className="btn btn-sm" onClick={() => applyReportPreset("LAST_7")}>Last 7 Days</button>
              <button className="btn btn-sm" onClick={() => applyReportPreset("ALL")}>All Time</button>
            </div>
          </div>

          <div className="panel">
            <h3 style={{ margin: "0 0 12px" }}>
              Z-Report & GST Summary ({fromDate || "Start"} {fromTime} → {toDate || "End"} {toTime})
            </h3>
            <div className="kpi-grid">
              <div className="kpi-card">
                <div className="kpi-label">Active / Voided Bills</div>
                <div className="kpi-value">{zReport.totalBills} / {zReport.voidedBills}</div>
              </div>
              <div className="kpi-card">
                <div className="kpi-label">Sales GST Applies To (before GST)</div>
                <div className="kpi-value">{fmt(zReport.gstTaxableSales)}</div>
                <div style={{ fontSize: 11, color: "var(--muted)" }}>
                  MRP / no GST: {fmt(zReport.nonGstSales)}
                </div>
              </div>
              <div className="kpi-card">
                <div className="kpi-label">GST Payable</div>
                <div className="kpi-value">{fmt(zReport.totalTaxCollected)}</div>
              </div>
              <div className="kpi-card">
                <div className="kpi-label">Swiggy / Zomato Orders</div>
                <div className="kpi-value" style={{ color: "var(--primary)" }}>
                  {zReport.aggregatorOrders}
                </div>
              </div>
              <div className="kpi-card">
                <div className="kpi-label">Credit Issued / Recovered</div>
                <div className="kpi-value" style={{ fontSize: 16 }}>
                  <span style={{ color: "var(--warn)" }}>{fmt(zReport.paymentBreakdown.CREDIT_TAB)}</span>
                  {" / "}
                  <span style={{ color: "var(--primary)" }}>{fmt(zReport.creditRecoveriesTotal)}</span>
                </div>
              </div>
              <div className="kpi-card">
                <div className="kpi-label">Daily Expenses (Window)</div>
                <div className="kpi-value" style={{ color: "var(--danger)" }}>
                  {fmt(reportExpensesSummary.totalExpenses)}
                </div>
              </div>
              <div className="kpi-card">
                <div className="kpi-label">Grand Total Sales</div>
                <div className="kpi-value" style={{ color: "var(--success)" }}>
                  {fmt(zReport.grandTotalCollected)}
                </div>
              </div>
            </div>
          </div>

          {zReport.upiAccountBreakdown.length > 0 && (
            <div className="panel">
              <h3 style={{ margin: "0 0 10px", fontSize: 15 }}>UPI Account-Wise Breakdown (Selected Window)</h3>
              <table>
                <thead>
                  <tr>
                    <th>Alias</th>
                    <th>Provider</th>
                    <th>UPI ID</th>
                    <th>Bank</th>
                    <th>Txns</th>
                    <th>Total Received</th>
                  </tr>
                </thead>
                <tbody>
                  {zReport.upiAccountBreakdown.map((u) => (
                    <tr key={u.upiAccountId}>
                      <td><strong>{u.alias}</strong></td>
                      <td>{u.provider}</td>
                      <td><code>{u.upiId}</code></td>
                      <td>{u.bankName}</td>
                      <td>{u.count}</td>
                      <td><strong>{fmt(u.amount)}</strong></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          <div className="panel">
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 10 }}>
              <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
                <h3 style={{ margin: 0 }}>Bill History ({shownBills.length})</h3>
                <select
                  className="select"
                  style={{ width: "auto" }}
                  aria-label="Bill filter"
                  value={auditFilter}
                  onChange={(e) => setAuditFilter(e.target.value as AuditFilter)}
                >
                  <option value="ALL">All bills</option>
                  <option value="AUDIT">Audit: voided, edited and cancelled</option>
                  <option value="VOIDED">Voided bills ({auditCounts.VOIDED})</option>
                  <option value="EDITED">Edited bills ({auditCounts.EDITED})</option>
                  <option value="CANCELLED">Cancelled orders, no bill ({auditCounts.CANCELLED})</option>
                </select>
              </div>
              {caps.canHardPurge && workspace.bills.length > 0 && reportOutletScope === "CURRENT" && (
                <button className="btn btn-sm btn-danger" onClick={() => handleSuperAdminHardPurge("ALL")}>
                  Super-Admin Hard Purge All
                </button>
              )}
            </div>
            {auditFilter === "CANCELLED" ? null : shownBills.length === 0 ? (
              <p style={{ color: "var(--muted)", margin: 0 }}>No bills found in selected date & time window.</p>
            ) : (
              <table>
                <thead>
                  <tr>
                    <th>Date / Time</th>
                    <th>Outlet</th>
                    <th>Bill #</th>
                    <th>Channel / Order ID</th>
                    <th>Payment</th>
                    <th>Total</th>
                    <th>Status</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {shownBills.map((b) => (
                    <tr key={b.id}>
                      <td>{formatLocalDateTime(b.issuedAt)}</td>
                      <td>
                        <strong>{b.outletName || workspace.restaurant.name}</strong>
                        {b.outletGstin && <div style={{ fontSize: 11, color: "var(--muted)" }}>{b.outletGstin}</div>}
                      </td>
                      <td><strong>{b.billNumber}</strong></td>
                      <td>
                        {b.tableCode
                          ? `${b.tableCode}${b.areaName ? ` - ${b.areaName}` : ""}`
                          : b.channel.replace("_", " ")}
                        {b.externalOrderId && <div style={{ fontSize: 11, color: "var(--primary)" }}>#{b.externalOrderId}</div>}
                      </td>
                      <td>
                        {b.payments.map((p, idx) => (
                          <div key={idx}>
                            <strong>{p.method === "CREDIT_TAB" ? "CREDIT" : p.method.replace("_", " ")}</strong>
                            {b.payments.length > 1 && ` ${fmt(p.amount)}`}
                            {p.method === "UPI" && p.upiAlias && (
                              <div style={{ fontSize: 11, color: "var(--primary)" }}>
                                {p.upiAlias} ({p.upiId})
                              </div>
                            )}
                          </div>
                        ))}
                        {b.creditCustomer && (
                          <div style={{ fontSize: 11, color: "var(--warn)" }}>
                            {b.creditCustomer.name} ({b.creditCustomer.phone})
                            {b.creditStatus ? ` • ${b.creditStatus}` : ""}
                          </div>
                        )}
                      </td>
                      <td>{isAggregator(b.channel) ? "NA" : fmt(b.calculation.grandTotal)}</td>
                      <td>
                        {b.status === "VOIDED" ? (
                          <>
                            <strong style={{ color: "var(--danger)" }}>VOIDED</strong>
                            <div style={{ fontSize: 11, color: "var(--danger)" }}>
                              By {b.voidedBy ?? "unknown"}
                              {b.voidedAt ? ` on ${formatLocalDateTime(b.voidedAt)}` : ""}. Reason: {b.voidReason}
                            </div>
                          </>
                        ) : openEditedBills.includes(b) ? (
                          "OPEN (not settled again yet)"
                        ) : (
                          "FINALIZED"
                        )}
                        {b.editLog?.map((e) => (
                          <div key={e.at} style={{ fontSize: 11, color: "var(--warn)", marginTop: 3 }}>
                            Edited by {e.by} on {formatLocalDateTime(e.at)}, was {fmt(e.previousTotal)}
                            {e.previousItems ? ` (${e.previousItems})` : ""}. Reason: {e.reason ?? "not recorded"}
                          </div>
                        ))}
                      </td>
                      <td style={{ display: openEditedBills.includes(b) ? "none" : "flex", gap: 6 }}>
                        {caps.canPrintBill && b.outletSlug === workspace.restaurant.slug && (
                          <button className="btn btn-sm" onClick={() => handleReprintBill(b)}>
                            Print
                          </button>
                        )}
                        {b.status === "FINALIZED" &&
                          caps.canVoidBill &&
                          b.orderItems &&
                          b.outletSlug === workspace.restaurant.slug && (
                            <button className="btn btn-sm" onClick={() => handleEditBill(b)}>
                              Edit
                            </button>
                          )}
                        {b.status === "FINALIZED" && caps.canVoidBill && b.outletSlug === workspace.restaurant.slug && (
                          <button className="btn btn-sm" onClick={() => handleVoidBill(b.id)}>
                            Void
                          </button>
                        )}
                        {caps.canHardPurge && b.outletSlug === workspace.restaurant.slug && (
                          <button
                            className="btn btn-sm btn-danger-outline"
                            onClick={() => handleSuperAdminHardPurge("SINGLE", b.id)}
                          >
                            Hard Purge
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>

          {(auditFilter === "CANCELLED" || auditFilter === "AUDIT") && (
            <div className="panel">
              <h3 style={{ margin: "0 0 10px" }}>Orders Cancelled Before Billing ({filteredCancelledOrders.length})</h3>
              {filteredCancelledOrders.length === 0 ? (
                <p style={{ color: "var(--muted)", margin: 0 }}>No cancelled orders in selected date & time window.</p>
              ) : (
                <table>
                  <thead>
                    <tr>
                      <th>Date / Time</th>
                      <th>Order</th>
                      <th>Items</th>
                      <th>Value</th>
                      <th>Cancelled By</th>
                      <th>Reason</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredCancelledOrders.map((c) => (
                      <tr key={c.id}>
                        <td>{formatLocalDateTime(c.at)}</td>
                        <td>
                          {c.tableCode
                            ? `${c.tableCode}${c.areaName ? ` - ${c.areaName}` : ""}`
                            : c.channel.replace("_", " ")}
                          {c.externalOrderId ? ` #${c.externalOrderId}` : ""}
                        </td>
                        <td>{c.items}</td>
                        <td>{isAggregator(c.channel) ? "NA" : fmt(c.total)}</td>
                        <td>{c.by}</td>
                        <td>{c.reason}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          )}
        </main>
      )}

      {tab === "settings" && caps.canManageSettings && (
        <SettingsManager
          key={workspace.restaurant.slug}
          workspace={workspace}
          canManageTables={caps.canManageTables}
          onUpdate={updateWorkspace}
          onPrint={handlePrint}
        />
      )}

      {tab === "settings" && !caps.canManageSettings && caps.canManageTables && (
        <main className="page-wrap">
          <TablesSettings workspace={workspace} onUpdate={updateWorkspace} />
        </main>
      )}

      <PrintWaitingNotice onPrintInBrowser={(pages) => setBrowserPages(pages)} />

      {browserPages && (
        <div className="print-area">
          {browserPages.map((page, idx) => (
            // Letter width is 0.6 of the font size, so this makes the slip fill the paper
            <pre key={idx} style={{ fontSize: `${((page.paper === "58mm" ? 48 : 72) / (page.cols * 0.602)).toFixed(3)}mm` }}>
              {page.text}
            </pre>
          ))}
        </div>
      )}
    </div>
  );
}
