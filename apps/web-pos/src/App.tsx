import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  buildDeltaKots,
  buildUpiPaymentUri,
  calculateBill,
  extractTenantSlugFromPath,
  formatCounterBillNumber,
  formatCurrency,
  generateExpenseReport,
  generateZReport,
  getBusinessDayWindow,
  getIndianFinancialYearCode,
  isWithinDateTimeRange,
  renderKotSlip,
  renderThermalReceipt,
  validateTenantSlug,
  type OrderCartItem,
  type OrderType,
  type PaymentMethod,
  type ThermalPaperWidth,
} from "@yam/domain-core";
import { CreditLedgerView } from "./components/CreditLedgerView";
import { DashboardView } from "./components/DashboardView";
import { ExpensesView } from "./components/ExpensesView";
import { KdsView } from "./components/KdsView";
import { LiveOrdersView } from "./components/LiveOrdersView";
import { LoginScreen } from "./components/LoginScreen";
import { MenuManager } from "./components/MenuManager";
import { SettingsManager } from "./components/SettingsManager";
import { StaffManager } from "./components/StaffManager";
import { SuperAdminPortal } from "./components/SuperAdminPortal";
import { clearPlatform, loadPlatform, savePlatform } from "./storage";
import {
  deleteWorkspaceFromCloud,
  fetchPlatformFromCloud,
  fetchWorkspaceFromCloud,
  pushPlatformAdminToCloud,
  pushWorkspaceToCloud,
  type CloudSyncStatus,
} from "./cloudSync";
import {
  ROLE_MATRIX,
  type ExtendedBill,
  type KdsTicket,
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
  | "tables"
  | "menu"
  | "credit"
  | "expenses"
  | "staff"
  | "reports"
  | "settings";
type BillingChannel = "DINE_IN" | "TAKEAWAY" | "COUNTER_TOKEN" | "SWIGGY" | "ZOMATO";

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
  const [channel, setChannel] = useState<BillingChannel>("DINE_IN");
  const [tableCode, setTableCode] = useState<string>("");
  const [priceList, setPriceList] = useState<"DEFAULT" | "AC" | "SWIGGY" | "ZOMATO">("DEFAULT");
  const [selectedCategory, setSelectedCategory] = useState<string>("ALL");
  const [search, setSearch] = useState<string>("");
  // Independent per-channel draft carts (DINE_IN without table, TAKEAWAY, COUNTER_TOKEN, SWIGGY, ZOMATO)
  const EMPTY_CHANNEL_CARTS: Record<
    BillingChannel,
    { items: OrderCartItem[]; billDiscount: number; externalOrderId: string }
  > = {
    DINE_IN: { items: [], billDiscount: 0, externalOrderId: "" },
    TAKEAWAY: { items: [], billDiscount: 0, externalOrderId: "" },
    COUNTER_TOKEN: { items: [], billDiscount: 0, externalOrderId: "" },
    SWIGGY: { items: [], billDiscount: 0, externalOrderId: "" },
    ZOMATO: { items: [], billDiscount: 0, externalOrderId: "" },
  };
  const [channelCarts, setChannelCarts] = useState(EMPTY_CHANNEL_CARTS);
  const [tableStatusFilter, setTableStatusFilter] = useState<"ALL" | "IN_USE" | "AVAILABLE">("ALL");
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>("CASH");
  const [selectedUpiAccountId, setSelectedUpiAccountId] = useState<string>("");
  const [creditCustomerName, setCreditCustomerName] = useState<string>("");
  const [creditCustomerPhone, setCreditCustomerPhone] = useState<string>("");
  const [paperWidth, setPaperWidth] = useState<ThermalPaperWidth>("80mm");
  const [previewSlip, setPreviewSlip] = useState<{ title: string; text: string; upiUri?: string } | null>(null);

  // Reports Date + Time + Outlet filter (defaults to 05:00 AM -> next day 05:00 AM business day)
  const initialBizDay = getBusinessDayWindow(new Date(), 5);
  const [fromDate, setFromDate] = useState<string>(initialBizDay.fromDate);
  const [fromTime, setFromTime] = useState<string>(initialBizDay.fromTime);
  const [toDate, setToDate] = useState<string>(initialBizDay.toDate);
  const [toTime, setToTime] = useState<string>(initialBizDay.toTime);
  const [reportOutletScope, setReportOutletScope] = useState<string>("CURRENT");

  // Table/Area creation state
  const [newAreaName, setNewAreaName] = useState("");
  const [newAreaPriceList, setNewAreaPriceList] = useState<"DEFAULT" | "AC">("DEFAULT");
  const [newTableCode, setNewTableCode] = useState("");
  const [newTableSeats, setNewTableSeats] = useState(4);
  const [newTableAreaId, setNewTableAreaId] = useState("");
  const [showRemoveTablesPanel, setShowRemoveTablesPanel] = useState(false);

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

  async function flushCloudQueue() {
    if (IS_DESKTOP) return;
    setSyncStatus("SYNCING");
    let allOk = true;
    const latest = latestPlatformRef.current;

    if (pendingAdminRef.current) {
      const ok = await pushPlatformAdminToCloud(latest.platformAdmin);
      if (ok) pendingAdminRef.current = false;
      else allOk = false;
    }

    for (const slug of Array.from(pendingSlugsRef.current)) {
      const ws = latest.restaurants[slug];
      const ok = ws ? await pushWorkspaceToCloud(slug, ws) : await deleteWorkspaceFromCloud(slug);
      if (ok) pendingSlugsRef.current.delete(slug);
      else allOk = false;
    }

    savePendingSync();
    setSyncStatus(allOk ? "SYNCED" : "OFFLINE_PENDING");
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
      if (activeSlug) {
        const remote = await fetchWorkspaceFromCloud(activeSlug);
        if (cancelled || !remote) {
          if (!cancelled) setSyncStatus("OFFLINE_PENDING");
          return;
        }
        setPlatform((prev) => {
          const nextRestaurants = { ...prev.restaurants };
          if (remote.workspace) nextRestaurants[activeSlug] = remote.workspace;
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
        setPlatform((prev) => {
          const next: PlatformState = {
            platformAdmin: remote.platformAdmin ?? prev.platformAdmin,
            restaurants:
              Object.keys(remote.restaurants).length > 0 ? remote.restaurants : prev.restaurants,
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
    setChannelCarts(EMPTY_CHANNEL_CARTS);
    setTableCode("");
  }

  function navigateToRestaurant(slug: string, keepUser?: UserAccount | null) {
    if (IS_DESKTOP) {
      setDesktopPinnedSlug(slug);
      setDesktopAdminUnlocked(false);
    } else {
      window.history.pushState({}, "", `/pos/${slug}`);
    }
    setActiveSlug(slug);
    setChannelCarts(EMPTY_CHANNEL_CARTS);
    setTableCode("");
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

  const filteredItems = useMemo(() => {
    if (!workspace) return [];
    const q = search.trim().toLowerCase();
    return workspace.menuItems.filter((item) => {
      if (selectedCategory !== "ALL" && item.categoryId !== selectedCategory) return false;
      if (!q) return true;
      return (
        item.name.toLowerCase().includes(q) ||
        item.shortCode.toLowerCase().includes(q) ||
        item.sku.toLowerCase().includes(q)
      );
    });
  }, [workspace, selectedCategory, search]);

  const isAggregatorChannel = channel === "SWIGGY" || channel === "ZOMATO";
  const aggConfig = workspace && isAggregatorChannel ? workspace.restaurant.aggregators[channel] : null;
  const isTableOrderMode = channel === "DINE_IN" && Boolean(tableCode);

  const activeTableOrder = useMemo(() => {
    if (!workspace || !isTableOrderMode) return null;
    return workspace.tableOrders[tableCode] ?? null;
  }, [workspace, isTableOrderMode, tableCode]);

  const activeChannelDraft = channelCarts[channel];
  const cart: OrderCartItem[] = isTableOrderMode
    ? activeTableOrder?.items ?? []
    : activeChannelDraft.items;
  const billDiscount: number = isTableOrderMode
    ? activeTableOrder?.billDiscount ?? 0
    : activeChannelDraft.billDiscount;
  const externalOrderId: string = activeChannelDraft.externalOrderId;

  function setExternalOrderId(val: string) {
    setChannelCarts((prev) => ({
      ...prev,
      [channel]: { ...prev[channel], externalOrderId: val },
    }));
  }

  function updateActiveCart(updater: (prev: OrderCartItem[]) => OrderCartItem[]) {
    if (isTableOrderMode && tableCode) {
      updateWorkspace((prev) => {
        const existing = prev.tableOrders[tableCode];
        const nextItems = updater(existing?.items ?? []);
        const nextOrders = { ...prev.tableOrders };
        if (nextItems.length === 0) {
          delete nextOrders[tableCode];
        } else {
          nextOrders[tableCode] = {
            tableCode,
            items: nextItems,
            billDiscount: existing?.billDiscount ?? 0,
            status: existing?.status ?? "RUNNING",
            openedAt: existing?.openedAt ?? new Date().toISOString(),
          };
        }
        return { ...prev, tableOrders: nextOrders };
      });
    } else {
      setChannelCarts((prev) => ({
        ...prev,
        [channel]: { ...prev[channel], items: updater(prev[channel].items) },
      }));
    }
  }

  function updateActiveDiscount(nextDiscount: number) {
    const clean = Math.max(0, nextDiscount || 0);
    if (isTableOrderMode && tableCode) {
      updateWorkspace((prev) => {
        const existing = prev.tableOrders[tableCode];
        if (!existing) return prev;
        return {
          ...prev,
          tableOrders: {
            ...prev.tableOrders,
            [tableCode]: { ...existing, billDiscount: clean },
          },
        };
      });
    } else {
      setChannelCarts((prev) => ({
        ...prev,
        [channel]: { ...prev[channel], billDiscount: clean },
      }));
    }
  }

  const allTablesFlat = useMemo(() => {
    if (!workspace) return [];
    return workspace.areas.flatMap((area) =>
      area.tables.map((t) => {
        const order = workspace.tableOrders[t.code];
        const itemCount = order ? order.items.reduce((sum, i) => sum + i.quantity, 0) : 0;
        const subtotal = order
          ? Math.round(
              (order.items.reduce((sum, i) => sum + i.quantity * i.unitPrice, 0) + Number.EPSILON) *
                100,
            ) / 100
          : 0;
        const occupied = Boolean(order && order.items.length > 0);
        const status: "AVAILABLE" | "RUNNING" | "KOT_PRINTED" = !occupied
          ? "AVAILABLE"
          : order.status === "KOT_PRINTED"
            ? "KOT_PRINTED"
            : "RUNNING";
        return {
          areaId: area.id,
          areaName: area.name,
          priceListCode: area.priceListCode,
          code: t.code,
          capacity: t.capacity,
          occupied,
          status,
          itemCount,
          subtotal,
        };
      }),
    );
  }, [workspace]);

  const tableStats = useMemo(() => {
    const total = allTablesFlat.length;
    const inUse = allTablesFlat.filter((t) => t.occupied).length;
    const kotSent = allTablesFlat.filter((t) => t.status === "KOT_PRINTED").length;
    const available = total - inUse;
    const runningValue =
      Math.round((allTablesFlat.reduce((sum, t) => sum + t.subtotal, 0) + Number.EPSILON) * 100) /
      100;
    return { total, inUse, kotSent, available, runningValue };
  }, [allTablesFlat]);

  const liveCalc = useMemo(() => {
    if (!workspace) return null;
    // On Swiggy/Zomato when ECO collects GST (Sec 9(5)), POS does NOT charge restaurant GST or guess commission
    const effectiveProfile =
      aggConfig?.ecoCollectsGst
        ? { ...workspace.restaurant.taxProfile, indiaGstMode: "UNREGISTERED" as const }
        : workspace.restaurant.taxProfile;

    return calculateBill(
      {
        lines: cart.map((c) => ({
          lineId: c.lineId,
          itemName: c.name,
          quantity: c.quantity,
          unitPrice: c.unitPrice,
          taxGroupId: c.taxGroupId,
          discountAmount: c.discountAmount,
          hsnOrSac: c.hsnOrSac,
          isMrp: c.isMrp,
          kitchenStation: c.kitchenStation,
        })),
        billDiscountAmount: billDiscount,
      },
      effectiveProfile,
    );
  }, [cart, billDiscount, workspace, aggConfig]);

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

  const zReport = useMemo(
    () => generateZReport(filteredReportBills, filteredReportSettlements),
    [filteredReportBills, filteredReportSettlements],
  );
  const reportExpensesSummary = useMemo(
    () => generateExpenseReport(filteredReportExpenses),
    [filteredReportExpenses],
  );

  const activeUpiAccounts = useMemo(
    () => (workspace ? workspace.upiAccounts.filter((u) => u.active) : []),
    [workspace],
  );

  const knownCreditCustomers = useMemo(() => {
    if (!workspace) return [];
    const map = new Map<string, { name: string; phone: string }>();
    for (const b of workspace.bills) {
      if (b.creditCustomer?.name && b.creditCustomer?.phone) {
        const key = b.creditCustomer.phone.trim();
        if (!map.has(key)) {
          map.set(key, { name: b.creditCustomer.name.trim(), phone: key });
        }
      }
    }
    return Array.from(map.values());
  }, [workspace]);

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
          const caps = ROLE_MATRIX[user.role];
          if (caps.canViewDashboard) setTab("dashboard");
          else if (caps.canBill) setTab("billing");
          else if (caps.canUseKds) setTab("kds");
          else setTab("reports");
        }}
      />
    );
  }

  const caps = ROLE_MATRIX[currentUser.role];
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

  const effectiveSelectedUpiId =
    activeUpiAccounts.some((u) => u.id === selectedUpiAccountId)
      ? selectedUpiAccountId
      : activeUpiAccounts[0]?.id ?? "";

  const pendingLiveOrdersCount = (workspace.liveOrders ?? []).filter(
    (o) => o.status === "RELAYED",
  ).length;
  const visibleTabs: Array<{ key: TabKey; label: string }> = [
    ...(caps.canViewDashboard ? [{ key: "dashboard" as const, label: "Dashboard" }] : []),
    ...(caps.canBill ? [{ key: "billing" as const, label: "Billing POS" }] : []),
    ...(caps.canBill
      ? [
          {
            key: "live-orders" as const,
            label: `Live Orders${pendingLiveOrdersCount > 0 ? ` (${pendingLiveOrdersCount} New)` : ""}`,
          },
        ]
      : []),
    ...(caps.canUseKds ? [{ key: "kds" as const, label: `Kitchen KDS${activeKdsCount > 0 ? ` (${activeKdsCount})` : ""}` }] : []),
    ...(caps.canBill || caps.canManageTables
      ? [
          {
            key: "tables" as const,
            label:
              tableStats.total > 0
                ? `Tables (${tableStats.inUse}/${tableStats.total} In Use)`
                : "Tables & Areas",
          },
        ]
      : []),
    ...(caps.canManageMenu ? [{ key: "menu" as const, label: "Menu & Prices" }] : []),
    ...(caps.canManageCredit ? [{ key: "credit" as const, label: `Credit Ledger${pendingCreditCount > 0 ? ` (${pendingCreditCount})` : ""}` }] : []),
    ...(caps.canManageExpenses ? [{ key: "expenses" as const, label: "Expenses" }] : []),
    ...(caps.canManageStaff ? [{ key: "staff" as const, label: "Staff & Roles" }] : []),
    ...(caps.canViewReports ? [{ key: "reports" as const, label: "Reports & Bills" }] : []),
    ...(caps.canManageSettings ? [{ key: "settings" as const, label: "Settings" }] : []),
  ];

  function openTableForBilling(code: string, areaPriceList?: string) {
    setChannel("DINE_IN");
    setTableCode(code);
    if (areaPriceList) {
      setPriceList(areaPriceList === "AC" ? "AC" : "DEFAULT");
    } else {
      const found = allTablesFlat.find((t) => t.code === code);
      if (found) setPriceList(found.priceListCode === "AC" ? "AC" : "DEFAULT");
    }
    setTab("billing");
  }

  function selectChannel(ch: BillingChannel) {
    setChannel(ch);
    if (ch === "SWIGGY") setPriceList("SWIGGY");
    else if (ch === "ZOMATO") setPriceList("ZOMATO");
    else if (priceList === "SWIGGY" || priceList === "ZOMATO") setPriceList("DEFAULT");
  }

  function addItemToCart(sku: string) {
    if (!workspace) return;
    const item = workspace.menuItems.find((m) => m.sku === sku);
    if (!item) return;
    const unitPrice = item.prices[priceList] || item.prices.DEFAULT;
    updateActiveCart((prev) => {
      const existing = prev.find((c) => c.sku === sku);
      if (existing) {
        return prev.map((c) => (c.sku === sku ? { ...c, quantity: c.quantity + 1 } : c));
      }
      return [
        ...prev,
        {
          lineId: `${sku}-${Date.now()}`,
          sku: item.sku,
          name: item.name,
          quantity: 1,
          unitPrice,
          taxGroupId: item.taxGroupId,
          isMrp: item.isMrp,
          kitchenStation: item.kitchenStation,
          kotPrintedQty: 0,
        },
      ];
    });
  }

  function handleSendKot() {
    if (!workspace) return;
    const orderTypeForKot: OrderType =
      channel === "SWIGGY" || channel === "ZOMATO" ? "DELIVERY" : channel;
    const kots = buildDeltaKots({
      items: cart,
      orderType: orderTypeForKot,
      tableCode: channel === "DINE_IN" && tableCode ? tableCode : undefined,
      nextKotNumber: workspace.kotSeq,
    });
    if (kots.length === 0) {
      alert("No new items to send to kitchen.");
      return;
    }

    const stationSendToKds = (stCode: string): boolean => {
      const cfg = workspace.stations.find((s) => s.code.toUpperCase() === stCode.toUpperCase());
      return cfg ? cfg.sendToKds : true;
    };

    const kdsKots = kots.filter((k) => stationSendToKds(k.station));
    const manualKots = kots.filter((k) => !stationSendToKds(k.station));

    const newKdsTickets: KdsTicket[] = kdsKots.map((k) => ({
      id: k.kotId + "-" + Date.now(),
      outletSlug: workspace.restaurant.slug,
      kotNumber: k.kotNumber,
      station: k.station,
      orderType: channel,
      externalOrderId: externalOrderId.trim() || undefined,
      tableCode: k.tableCode,
      status: "NEW",
      createdAt: k.createdAt,
      items: k.items.map((it, idx) => ({
        id: `${k.kotId}-item-${idx}`,
        name: it.name,
        qty: it.deltaQty,
        note: it.kitchenNote,
        done: false,
      })),
    }));

    updateWorkspace((prev) => {
      const nextOrders = { ...prev.tableOrders };
      if (isTableOrderMode && tableCode && nextOrders[tableCode]) {
        nextOrders[tableCode] = {
          ...nextOrders[tableCode],
          status: "KOT_PRINTED",
          items: nextOrders[tableCode].items.map((c) => ({ ...c, kotPrintedQty: c.quantity })),
        };
      }
      return {
        ...prev,
        kotSeq: prev.kotSeq + kots.length,
        kdsTickets: [...newKdsTickets, ...prev.kdsTickets],
        tableOrders: nextOrders,
      };
    });

    if (!isTableOrderMode) {
      setChannelCarts((prev) => ({
        ...prev,
        [channel]: {
          ...prev[channel],
          items: prev[channel].items.map((c) => ({ ...c, kotPrintedQty: c.quantity })),
        },
      }));
    }
    const combined = kots
      .map((k) => {
        const routingNote = stationSendToKds(k.station)
          ? `[ROUTED TO ${k.station} KDS]`
          : `[MANUAL / COUNTER SLIP — HAND TO ${k.station} COUNTER (NOT SENT TO MAIN KITCHEN KDS)]`;
        return `${routingNote}\n${renderKotSlip(k, paperWidth)}`;
      })
      .join("\n\n");
    const routingSummary = [
      kdsKots.length > 0 ? `${kdsKots.length} to KDS` : "",
      manualKots.length > 0 ? `${manualKots.length} Manual Counter Slip(s)` : "",
    ]
      .filter(Boolean)
      .join(" + ");
    setPreviewSlip({
      title: `KOT Generated (${routingSummary})`,
      text: combined,
    });
  }

  function handleFinalizeBill() {
    if (!workspace || !liveCalc || cart.length === 0 || !currentUser) return;
    if (isAggregatorChannel && !externalOrderId.trim()) {
      alert(`Please enter the ${channel} Order ID (e.g. ${channel === "SWIGGY" ? "SWG-12345" : "ZMT-12345"}) for tracking.`);
      return;
    }

    const effectivePayment: PaymentMethod = isAggregatorChannel
      ? "AGGREGATOR_SETTLEMENT"
      : paymentMethod;

    let chosenUpi = undefined;
    if (effectivePayment === "UPI") {
      chosenUpi = activeUpiAccounts.find((u) => u.id === effectiveSelectedUpiId);
      if (activeUpiAccounts.length > 0 && !chosenUpi) {
        alert("Please select an active UPI QR account for this UPI payment.");
        return;
      }
    }

    if (effectivePayment === "CREDIT_TAB") {
      if (!creditCustomerName.trim() || !creditCustomerPhone.trim()) {
        alert("Please enter both Customer Name and Customer Phone Number for Credit bills.");
        return;
      }
    }

    const fy = getIndianFinancialYearCode(new Date());
    const seqKey = `${counterCode}:${liveCalc.documentType}:${fy}`;
    const nextSeq = (workspace.billSeq[seqKey] ?? 0) + 1;

    const billNumber = formatCounterBillNumber({
      counterPrefix: counterCode,
      documentType: liveCalc.documentType,
      financialYearCode: fy,
      sequence: nextSeq,
    });

    const orderType: OrderType = isAggregatorChannel ? "DELIVERY" : channel;

    const bill: ExtendedBill = {
      id: `bill-${Date.now()}`,
      customerId: workspace.restaurant.customerName,
      restaurantId: workspace.restaurant.slug,
      outletSlug: workspace.restaurant.slug,
      outletName: workspace.restaurant.name,
      outletGstin: workspace.restaurant.gstin || undefined,
      counterId: counterCode,
      billNumber,
      documentType: liveCalc.documentType,
      orderType,
      channel,
      externalOrderId: isAggregatorChannel ? externalOrderId.trim() : undefined,
      entryMode: isAggregatorChannel ? "MANUAL_OFFLINE" : undefined,
      tableCode: channel === "DINE_IN" && tableCode ? tableCode : undefined,
      status: "FINALIZED",
      issuedAt: new Date().toISOString(),
      cashierName: currentUser.fullName,
      calculation: liveCalc,
      payments: [
        {
          method: effectivePayment,
          amount: liveCalc.grandTotal,
          reference: isAggregatorChannel ? `${channel}:${externalOrderId.trim()}` : undefined,
          upiAccountId: chosenUpi?.id,
          upiAlias: chosenUpi?.alias,
          upiId: chosenUpi?.upiId,
          upiProvider: chosenUpi?.provider,
          upiBankName: chosenUpi?.bankName,
        },
      ],
      creditCustomer:
        effectivePayment === "CREDIT_TAB"
          ? { name: creditCustomerName.trim(), phone: creditCustomerPhone.trim() }
          : undefined,
      creditStatus: effectivePayment === "CREDIT_TAB" ? "PENDING" : undefined,
      creditPaidAmount: effectivePayment === "CREDIT_TAB" ? 0 : undefined,
    };

    updateWorkspace((prev) => {
      const nextOrders = { ...prev.tableOrders };
      if (isTableOrderMode && tableCode) {
        delete nextOrders[tableCode];
      }
      return {
        ...prev,
        billSeq: { ...prev.billSeq, [seqKey]: nextSeq },
        bills: [bill, ...prev.bills],
        tableOrders: nextOrders,
      };
    });

    const text = renderThermalReceipt({
      bill,
      restaurantName: workspace.restaurant.name,
      headerLines: workspace.restaurant.receiptHeader,
      footerLines: workspace.restaurant.receiptFooter,
      taxProfile: workspace.restaurant.taxProfile,
      width: paperWidth,
    });
    const resolvedVpa = chosenUpi?.upiId || workspace.restaurant.upiVpa;
    const upiUri =
      !isAggregatorChannel && effectivePayment === "UPI" && resolvedVpa
        ? buildUpiPaymentUri({
            vpa: resolvedVpa,
            payeeName: workspace.restaurant.name,
            amount: liveCalc.grandTotal,
            billNumber,
          })
        : undefined;

    setPreviewSlip({ title: `Receipt ${billNumber} (${paperWidth})`, text, upiUri });
    if (!isTableOrderMode) {
      setChannelCarts((prev) => ({
        ...prev,
        [channel]: { items: [], billDiscount: 0, externalOrderId: "" },
      }));
    }
    setCreditCustomerName("");
    setCreditCustomerPhone("");
    setPaymentMethod("CASH");
  }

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
    if (!caps.canVoidBill || !currentUser) return;
    const reason = window.prompt("Enter mandatory Void/Cancel reason (bill will be retained):");
    if (!reason || !reason.trim()) return;
    updateWorkspace((prev) => ({
      ...prev,
      bills: prev.bills.map((b) =>
        b.id === billId
          ? { ...b, status: "VOIDED", voidReason: reason.trim(), voidedBy: currentUser.fullName }
          : b,
      ),
    }));
  }

  function handleSuperAdminHardPurge(mode: "SINGLE" | "ALL", billId?: string) {
    if (!caps.canHardPurge || !workspace) return;
    if (mode === "ALL") {
      const typed = window.prompt(
        `PERMANENT HARD PURGE (NO TRACE): Type "${workspace.restaurant.slug}" to permanently delete ALL ${workspace.bills.length} bills.`,
      );
      if (typed !== workspace.restaurant.slug) return;
      updateWorkspace((prev) => ({ ...prev, bills: [] }));
      return;
    }
    if (billId && window.confirm("PERMANENT HARD PURGE: Delete this bill permanently with no trace?")) {
      updateWorkspace((prev) => ({
        ...prev,
        bills: prev.bills.filter((b) => b.id !== billId),
      }));
    }
  }

  function addArea(e: React.FormEvent) {
    e.preventDefault();
    if (!newAreaName.trim()) return;
    const id = `area-${Date.now()}`;
    updateWorkspace((prev) => ({
      ...prev,
      areas: [...prev.areas, { id, name: newAreaName.trim(), priceListCode: newAreaPriceList, tables: [] }],
    }));
    if (!newTableAreaId) setNewTableAreaId(id);
    setNewAreaName("");
  }

  function addTable(e: React.FormEvent) {
    e.preventDefault();
    if (!workspace) return;
    const areaId = newTableAreaId || workspace.areas[0]?.id;
    if (!areaId || !newTableCode.trim()) return;
    updateWorkspace((prev) => ({
      ...prev,
      areas: prev.areas.map((a) =>
        a.id === areaId
          ? { ...a, tables: [...a.tables, { code: newTableCode.trim().toUpperCase(), capacity: Number(newTableSeats) || 4 }] }
          : a,
      ),
    }));
    setNewTableCode("");
  }

  function deleteTable(areaId: string, code: string) {
    if (!caps.canManageTables || !workspace) return;
    if (workspace.tableOrders[code]?.items.length) {
      alert(`Table ${code} is currently IN USE. Settle or clear its order before removing it.`);
      return;
    }
    const typed = window.prompt(
      `Confirm permanent removal of Table "${code}".\nType "${code}" to delete this table:`,
    );
    if (typed?.trim().toUpperCase() !== code.toUpperCase()) return;
    updateWorkspace((prev) => ({
      ...prev,
      areas: prev.areas.map((a) =>
        a.id === areaId ? { ...a, tables: a.tables.filter((t) => t.code !== code) } : a,
      ),
    }));
    if (tableCode === code) setTableCode("");
  }

  return (
    <div>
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
              onClick={() => setTab(t.key)}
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
              setChannelCarts(EMPTY_CHANNEL_CARTS);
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

      {tab === "live-orders" && caps.canBill && (
        <LiveOrdersView
          workspace={workspace}
          paperWidth={paperWidth}
          onUpdate={updateWorkspace}
          onPrintSlip={(title, text) => setPreviewSlip({ title, text })}
        />
      )}

      {tab === "kds" && caps.canUseKds && (
        <KdsView workspace={workspace} onUpdate={updateWorkspace} />
      )}

      {tab === "billing" && liveCalc && (
        <main className="pos-grid">
          <section className="panel">
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
              <input
                className="input"
                style={{ flex: 1, minWidth: 200 }}
                placeholder="Search item name or shortcode + Enter..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && filteredItems.length > 0) {
                    addItemToCart(filteredItems[0].sku);
                    setSearch("");
                  }
                }}
              />
              <select
                className="select"
                style={{ width: "auto" }}
                value={priceList}
                onChange={(e) => setPriceList(e.target.value as "DEFAULT" | "AC" | "SWIGGY" | "ZOMATO")}
              >
                <option value="DEFAULT">Default / Non-AC</option>
                <option value="AC">AC Room Rate</option>
                <option value="SWIGGY">Swiggy Rate</option>
                <option value="ZOMATO">Zomato Rate</option>
              </select>
              <select
                className="select"
                style={{ width: "auto" }}
                value={paperWidth}
                onChange={(e) => setPaperWidth(e.target.value as ThermalPaperWidth)}
              >
                <option value="80mm">80mm</option>
                <option value="58mm">58mm</option>
              </select>
            </div>

            <div style={{ display: "flex", gap: 6, marginTop: 10, flexWrap: "wrap" }}>
              <button
                className={`btn btn-sm ${selectedCategory === "ALL" ? "btn-active" : ""}`}
                onClick={() => setSelectedCategory("ALL")}
              >
                All
              </button>
              {workspace.categories.map((cat) => (
                <button
                  key={cat.id}
                  className={`btn btn-sm ${selectedCategory === cat.id ? "btn-active" : ""}`}
                  onClick={() => setSelectedCategory(cat.id)}
                >
                  {cat.name}
                </button>
              ))}
            </div>

            {workspace.menuItems.length === 0 ? (
              <div style={{ marginTop: 28, textAlign: "center", color: "var(--muted)" }}>
                <p>No menu items configured yet.</p>
                {caps.canManageMenu && (
                  <button className="btn btn-primary" onClick={() => setTab("menu")}>
                    Go to Menu & Prices to Add Items
                  </button>
                )}
              </div>
            ) : (
              <div className="menu-grid">
                {filteredItems.map((item) => (
                  <button key={item.sku} className="item-card" onClick={() => addItemToCart(item.sku)}>
                    <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 4 }}>
                      <div style={{ display: "flex", gap: 4 }}>
                        <span className={`badge ${item.dietaryTag === "NON_VEG" ? "badge-nonveg" : "badge-veg"}`}>
                          {item.dietaryTag}
                        </span>
                        {item.isMrp && <span className="badge badge-role">MRP</span>}
                      </div>
                      <span style={{ color: "var(--muted)", fontSize: 11 }}>
                        {item.shortCode ? `#${item.shortCode}` : item.kitchenStation}
                      </span>
                    </div>
                    <div style={{ fontWeight: 600, fontSize: 14 }}>{item.name}</div>
                    <div style={{ color: "var(--primary)", marginTop: 6, fontWeight: 700 }}>
                      {fmt(item.prices[priceList] || item.prices.DEFAULT)}
                    </div>
                  </button>
                ))}
              </div>
            )}
          </section>

          <section className="panel" style={{ display: "flex", flexDirection: "column" }}>
            <div style={{ display: "flex", gap: 6, marginBottom: 10, flexWrap: "wrap", alignItems: "center" }}>
              {(["DINE_IN", "TAKEAWAY", "COUNTER_TOKEN", "SWIGGY", "ZOMATO"] as BillingChannel[]).map((ch) => (
                <button
                  key={ch}
                  className={`btn btn-sm ${channel === ch ? "btn-active" : ""}`}
                  onClick={() => selectChannel(ch)}
                >
                  {ch.replace("_", " ")}
                </button>
              ))}
              {channel === "DINE_IN" && allTablesFlat.length > 0 && (
                <select
                  className="select"
                  style={{ width: "auto" }}
                  value={tableCode}
                  onChange={(e) => {
                    const code = e.target.value;
                    setTableCode(code);
                    const found = allTablesFlat.find((t) => t.code === code);
                    if (found) setPriceList(found.priceListCode === "AC" ? "AC" : "DEFAULT");
                  }}
                >
                  <option value="">No Table (Quick Dine-In)</option>
                  {allTablesFlat.map((t) => (
                    <option key={t.code} value={t.code}>
                      {t.code} ({t.areaName}) — {t.occupied ? `In Use (${fmt(t.subtotal)})` : "Available"}
                    </option>
                  ))}
                </select>
              )}
            </div>

            {channel === "DINE_IN" && allTablesFlat.length > 0 && (
              <div className="table-strip">
                <div
                  style={{
                    width: "100%",
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    fontSize: 11,
                    color: "var(--text-secondary)",
                    marginBottom: 2,
                  }}
                >
                  <span>
                    <strong>Live Tables:</strong>{" "}
                    <span style={{ color: "var(--warn)", fontWeight: 700 }}>{tableStats.inUse} In Use</span>
                    {" • "}
                    <span style={{ color: "var(--success)", fontWeight: 700 }}>{tableStats.available} Available</span>
                    {" / "}
                    {tableStats.total} Total
                  </span>
                  {isTableOrderMode && cart.length > 0 && (
                    <button
                      type="button"
                      className="btn btn-sm btn-danger-outline"
                      style={{ padding: "2px 7px", fontSize: 11 }}
                      onClick={() => {
                        if (window.confirm(`Clear all items on Table ${tableCode} and mark it Available?`)) {
                          updateActiveCart(() => []);
                        }
                      }}
                    >
                      Clear {tableCode}
                    </button>
                  )}
                </div>
                {allTablesFlat.map((t) => {
                  const chipClass =
                    t.status === "KOT_PRINTED"
                      ? "kot-sent"
                      : t.occupied
                        ? "occupied"
                        : "available";
                  return (
                    <button
                      key={t.code}
                      type="button"
                      className={`table-chip ${chipClass} ${tableCode === t.code ? "selected" : ""}`}
                      onClick={() => openTableForBilling(t.code, t.priceListCode)}
                      title={`${t.code} (${t.areaName}) — ${t.occupied ? `${t.itemCount} items • ${fmt(t.subtotal)}` : "Available"}`}
                    >
                      <span>{t.code}</span>
                      {t.occupied ? (
                        <span style={{ fontSize: 10 }}>
                          {t.status === "KOT_PRINTED" ? "KOT" : "•"} {fmt(t.subtotal)}
                        </span>
                      ) : (
                        <span style={{ fontSize: 10, opacity: 0.75 }}>Free</span>
                      )}
                    </button>
                  );
                })}
              </div>
            )}

            {isAggregatorChannel && (
              <div style={{ marginBottom: 10, padding: 10, borderRadius: 8, background: "var(--surface-subtle)", border: "1px solid var(--border)" }}>
                <div className="field">
                  <label>{channel} Order ID (Manual / Offline Entry) *</label>
                  <input
                    className="input"
                    placeholder={channel === "SWIGGY" ? "e.g. SWG-19482736" : "e.g. ZMT-88271625"}
                    value={externalOrderId}
                    onChange={(e) => setExternalOrderId(e.target.value)}
                  />
                </div>
                <div style={{ fontSize: 11, color: "var(--muted)", marginTop: 6 }}>
                  In online cloud mode, orders arrive automatically via <code>/webhooks/aggregators/{channel}</code>.
                  GST is collected by {channel} (Sec 9(5)); commission & coupon deductions are reconciled from {channel}'s settlement report.
                </div>
              </div>
            )}

            <div style={{ flex: 1, overflowY: "auto" }}>
              {isTableOrderMode && (
                <div
                  style={{
                    fontSize: 12,
                    fontWeight: 700,
                    color: "var(--primary)",
                    marginBottom: 6,
                    display: "flex",
                    justifyContent: "space-between",
                  }}
                >
                  <span>Active Order: Table {tableCode}</span>
                  <span>
                    {activeTableOrder?.status === "KOT_PRINTED"
                      ? "KOT Sent"
                      : cart.length > 0
                        ? "In Use"
                        : "Available"}
                  </span>
                </div>
              )}
              {cart.length === 0 ? (
                <p style={{ color: "var(--muted)", fontSize: 13 }}>
                  {isTableOrderMode
                    ? `Table ${tableCode} is currently available. Click menu items on the left to add to Table ${tableCode}.`
                    : "Select menu items to build an order."}
                </p>
              ) : (
                <table>
                  <thead>
                    <tr>
                      <th>Item</th>
                      <th>Qty</th>
                      <th>Amt</th>
                    </tr>
                  </thead>
                  <tbody>
                    {cart.map((c) => (
                      <tr key={c.lineId}>
                        <td>
                          <strong>{c.name}</strong>
                          <div style={{ fontSize: 11, color: "var(--muted)" }}>{c.kitchenStation}</div>
                        </td>
                        <td>
                          <button
                            className="btn btn-sm"
                            onClick={() =>
                              updateActiveCart((prev) =>
                                prev
                                  .map((x) => (x.lineId === c.lineId ? { ...x, quantity: x.quantity - 1 } : x))
                                  .filter((x) => x.quantity > 0),
                              )
                            }
                          >
                            -
                          </button>{" "}
                          {c.quantity}{" "}
                          <button
                            className="btn btn-sm"
                            onClick={() =>
                              updateActiveCart((prev) =>
                                prev.map((x) => (x.lineId === c.lineId ? { ...x, quantity: x.quantity + 1 } : x)),
                              )
                            }
                          >
                            +
                          </button>
                        </td>
                        <td>{fmt(c.quantity * c.unitPrice)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>

            <div style={{ borderTop: "1px solid var(--border)", paddingTop: 10, marginTop: 10 }}>
              <div style={{ display: "flex", justifyContent: "space-between", fontSize: 13 }}>
                <span>Subtotal</span>
                <span>{fmt(liveCalc.subtotal)}</span>
              </div>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: 13, marginTop: 4 }}>
                <span>Bill Discount</span>
                <input
                  className="input"
                  type="number"
                  style={{ width: 90, padding: "4px 8px" }}
                  value={billDiscount}
                  onChange={(e) => updateActiveDiscount(Number(e.target.value))}
                />
              </div>
              {!isAggregatorChannel &&
                liveCalc.taxBreakdown.map((t) => (
                  <div key={t.code} style={{ display: "flex", justifyContent: "space-between", fontSize: 12, color: "var(--muted)", marginTop: 2 }}>
                    <span>{t.name} ({t.ratePercent}%)</span>
                    <span>{fmt(t.amount)}</span>
                  </div>
                ))}

              <div style={{ display: "flex", justifyContent: "space-between", fontSize: 18, fontWeight: 700, marginTop: 8 }}>
                <span>{isAggregatorChannel ? `${channel} Order Value` : "Grand Total"}</span>
                <span style={{ color: "var(--success)" }}>{fmt(liveCalc.grandTotal)}</span>
              </div>

              {isAggregatorChannel ? (
                <div
                  style={{
                    marginTop: 10,
                    padding: "8px 10px",
                    borderRadius: 8,
                    background: "var(--primary-soft)",
                    border: "1px solid #99f6e4",
                    fontSize: 12,
                    color: "var(--primary)",
                    fontWeight: 600,
                  }}
                >
                  Payment Mode: {channel} Online Settlement (Weekly / Monthly Bank Payout)
                </div>
              ) : (
                <div style={{ display: "grid", gap: 8, marginTop: 10 }}>
                  <div style={{ display: "flex", gap: 6 }}>
                    {(
                      [
                        { method: "CASH", label: "CASH" },
                        { method: "UPI", label: "UPI" },
                        { method: "CARD", label: "CARD" },
                        { method: "CREDIT_TAB", label: "CREDIT" },
                      ] as Array<{ method: PaymentMethod; label: string }>
                    ).map((opt) => (
                      <button
                        key={opt.method}
                        className={`btn btn-sm ${paymentMethod === opt.method ? "btn-active" : ""}`}
                        style={{ flex: 1 }}
                        onClick={() => setPaymentMethod(opt.method)}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>

                  {paymentMethod === "UPI" && (
                    <div
                      style={{
                        padding: 10,
                        borderRadius: 8,
                        background: "var(--surface-subtle)",
                        border: "1px solid var(--border)",
                      }}
                    >
                      <div className="field">
                        <label>Select UPI QR Account *</label>
                        {activeUpiAccounts.length === 0 ? (
                          <div style={{ fontSize: 12, color: "var(--warn)" }}>
                            No active UPI accounts configured.{" "}
                            {caps.canManageSettings && (
                              <button
                                type="button"
                                className="btn btn-sm"
                                style={{ marginLeft: 6 }}
                                onClick={() => setTab("settings")}
                              >
                                Add UPI in Settings
                              </button>
                            )}
                          </div>
                        ) : (
                          <select
                            className="select"
                            value={effectiveSelectedUpiId}
                            onChange={(e) => setSelectedUpiAccountId(e.target.value)}
                          >
                            {activeUpiAccounts.map((u) => (
                              <option key={u.id} value={u.id}>
                                {u.alias} — {u.provider} ({u.upiId}
                                {u.bankName ? ` • ${u.bankName}` : ""})
                              </option>
                            ))}
                          </select>
                        )}
                      </div>
                    </div>
                  )}

                  {paymentMethod === "CREDIT_TAB" && (
                    <div
                      style={{
                        padding: 10,
                        borderRadius: 8,
                        background: "var(--warn-soft)",
                        border: "1px solid #fcd34d",
                        display: "grid",
                        gap: 8,
                      }}
                    >
                      <div style={{ fontSize: 12, fontWeight: 700, color: "var(--warn)" }}>
                        Credit Bill (Pending Payment — Tracked in Credit Ledger)
                      </div>
                      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
                        <div className="field">
                          <label>Customer Name *</label>
                          <input
                            className="input"
                            placeholder="e.g. Rahul Sharma"
                            value={creditCustomerName}
                            onChange={(e) => setCreditCustomerName(e.target.value)}
                          />
                        </div>
                        <div className="field">
                          <label>Customer Phone *</label>
                          <input
                            className="input"
                            placeholder="e.g. 9876543210"
                            value={creditCustomerPhone}
                            onChange={(e) => setCreditCustomerPhone(e.target.value)}
                          />
                        </div>
                      </div>
                      {knownCreditCustomers.length > 0 && (
                        <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
                          <span style={{ fontSize: 11, color: "var(--text-secondary)" }}>Recent:</span>
                          {knownCreditCustomers.slice(0, 5).map((cust) => (
                            <button
                              key={cust.phone}
                              type="button"
                              className="btn btn-sm"
                              onClick={() => {
                                setCreditCustomerName(cust.name);
                                setCreditCustomerPhone(cust.phone);
                              }}
                            >
                              {cust.name} ({cust.phone})
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}

              <div style={{ display: "flex", gap: 8, marginTop: 10 }}>
                <button className="btn" style={{ flex: 1 }} onClick={handleSendKot}>
                  Send KOT (to KDS)
                </button>
                <button className="btn btn-success" style={{ flex: 2 }} onClick={handleFinalizeBill}>
                  {isAggregatorChannel ? `Record ${channel} Order` : "Settle & Print Bill"}
                </button>
              </div>
            </div>
          </section>
        </main>
      )}

      {tab === "tables" && (
        <main className="page-wrap" style={{ display: "grid", gap: 16 }}>
          {/* Live Table Status Overview */}
          <div className="panel" style={{ display: "grid", gap: 12 }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 10 }}>
              <div>
                <h2 style={{ margin: 0, fontSize: 19 }}>Live Table View — {workspace.restaurant.name}</h2>
                <div style={{ fontSize: 12, color: "var(--muted)" }}>
                  Click any table to view its running order, add items, send KOT, or settle the bill.
                </div>
              </div>
              <div style={{ display: "flex", gap: 6 }}>
                {(
                  [
                    { key: "ALL", label: `All (${tableStats.total})` },
                    { key: "IN_USE", label: `In Use (${tableStats.inUse})` },
                    { key: "AVAILABLE", label: `Available (${tableStats.available})` },
                  ] as const
                ).map((f) => (
                  <button
                    key={f.key}
                    className={`btn btn-sm ${tableStatusFilter === f.key ? "btn-active" : ""}`}
                    onClick={() => setTableStatusFilter(f.key)}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="kpi-grid" style={{ marginBottom: 0 }}>
              <div className="kpi-card">
                <div className="kpi-label">Total Tables</div>
                <div className="kpi-value">{tableStats.total}</div>
              </div>
              <div className="kpi-card">
                <div className="kpi-label">Tables In Use (Occupied)</div>
                <div className="kpi-value" style={{ color: tableStats.inUse > 0 ? "var(--warn)" : "var(--text)" }}>
                  {tableStats.inUse}
                </div>
                <div style={{ fontSize: 11, color: "var(--muted)" }}>
                  Running Total: <strong>{fmt(tableStats.runningValue)}</strong>
                </div>
              </div>
              <div className="kpi-card">
                <div className="kpi-label">KOT Sent to Kitchen</div>
                <div className="kpi-value" style={{ color: "var(--primary)" }}>{tableStats.kotSent}</div>
              </div>
              <div className="kpi-card">
                <div className="kpi-label">Available Tables</div>
                <div className="kpi-value" style={{ color: "var(--success)" }}>{tableStats.available}</div>
              </div>
            </div>
          </div>

          {workspace.areas.length === 0 ? (
            <div className="panel" style={{ color: "var(--muted)" }}>
              No dining areas or tables added yet. Add your first area below.
            </div>
          ) : (
            workspace.areas.map((area) => {
              const areaTables = area.tables
                .map((t) => {
                  const info = allTablesFlat.find((x) => x.code === t.code);
                  return { ...t, info };
                })
                .filter((t) => {
                  if (tableStatusFilter === "IN_USE") return Boolean(t.info?.occupied);
                  if (tableStatusFilter === "AVAILABLE") return !t.info?.occupied;
                  return true;
                });

              return (
                <div key={area.id} className="panel">
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 6 }}>
                    <h3 style={{ margin: 0 }}>
                      {area.name}{" "}
                      <span style={{ color: "var(--muted)", fontSize: 12 }}>({area.priceListCode} pricing)</span>
                    </h3>
                    <span style={{ fontSize: 12, color: "var(--muted)" }}>
                      {area.tables.filter((t) => Boolean(workspace.tableOrders[t.code]?.items.length)).length} /{" "}
                      {area.tables.length} In Use
                    </span>
                  </div>
                  {areaTables.length === 0 ? (
                    <p style={{ margin: "8px 0 0", fontSize: 13, color: "var(--muted)" }}>
                      No tables match the selected status filter in this area.
                    </p>
                  ) : (
                    <div className="table-grid">
                      {areaTables.map((t) => {
                        const occupied = Boolean(t.info?.occupied);
                        const status = t.info?.status ?? "AVAILABLE";
                        const cardClass =
                          status === "KOT_PRINTED"
                            ? "kot-sent"
                            : occupied
                              ? "occupied"
                              : "available";
                        return (
                          <div
                            key={t.code}
                            className={`table-card ${cardClass}`}
                            onClick={() => openTableForBilling(t.code, area.priceListCode)}
                          >
                            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 4 }}>
                              <span style={{ fontSize: 17, fontWeight: 700 }}>{t.code}</span>
                              <span
                                className={`badge ${
                                  status === "KOT_PRINTED"
                                    ? "badge-role"
                                    : occupied
                                      ? "badge-nonveg"
                                      : "badge-veg"
                                }`}
                              >
                                {status === "KOT_PRINTED" ? "KOT Sent" : occupied ? "In Use" : "Available"}
                              </span>
                            </div>
                            <div style={{ fontSize: 12, color: "var(--muted)" }}>{t.capacity} seats</div>
                            {occupied ? (
                              <div style={{ marginTop: 6, fontSize: 12, fontWeight: 700, color: "var(--text)" }}>
                                {t.info?.itemCount} item(s) • {fmt(t.info?.subtotal ?? 0)}
                              </div>
                            ) : (
                              <div style={{ marginTop: 6, fontSize: 11, color: "var(--success)", fontWeight: 600 }}>
                                Click to start order
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })
          )}

          {caps.canManageTables && (
            <div className="panel" style={{ display: "grid", gap: 14 }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
                <div>
                  <h3 style={{ margin: 0 }}>Configure Areas &amp; Tables — {workspace.restaurant.name}</h3>
                  <div style={{ fontSize: 12, color: "var(--muted)" }}>
                    Only Super Admin and Restaurant Owner can add or remove tables.
                  </div>
                </div>
                {allTablesFlat.length > 0 && (
                  <button
                    type="button"
                    className={`btn btn-sm ${showRemoveTablesPanel ? "btn-active" : "btn-danger-outline"}`}
                    onClick={() => setShowRemoveTablesPanel((v) => !v)}
                  >
                    {showRemoveTablesPanel ? "Close Table Removal" : "Remove Tables (Protected)"}
                  </button>
                )}
              </div>
              <form onSubmit={addArea} style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
                <input
                  className="input"
                  style={{ maxWidth: 240 }}
                  placeholder="Area name (e.g. Non-AC Hall, AC Room)"
                  value={newAreaName}
                  onChange={(e) => setNewAreaName(e.target.value)}
                />
                <select
                  className="select"
                  style={{ width: "auto" }}
                  value={newAreaPriceList}
                  onChange={(e) => setNewAreaPriceList(e.target.value as "DEFAULT" | "AC")}
                >
                  <option value="DEFAULT">Default Price List</option>
                  <option value="AC">AC Price List</option>
                </select>
                <button type="submit" className="btn btn-primary">Add Area</button>
              </form>

              {workspace.areas.length > 0 && (
                <form onSubmit={addTable} style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
                  <select
                    className="select"
                    style={{ width: "auto" }}
                    value={newTableAreaId || workspace.areas[0].id}
                    onChange={(e) => setNewTableAreaId(e.target.value)}
                  >
                    {workspace.areas.map((a) => (
                      <option key={a.id} value={a.id}>{a.name}</option>
                    ))}
                  </select>
                  <input
                    className="input"
                    style={{ maxWidth: 140 }}
                    placeholder="Table code (T1)"
                    value={newTableCode}
                    onChange={(e) => setNewTableCode(e.target.value)}
                  />
                  <input
                    className="input"
                    type="number"
                    min={1}
                    style={{ maxWidth: 100 }}
                    value={newTableSeats}
                    onChange={(e) => setNewTableSeats(Number(e.target.value))}
                  />
                  <button type="submit" className="btn btn-primary">Add Table</button>
                </form>
              )}

              {showRemoveTablesPanel && (
                <div
                  style={{
                    borderTop: "1px solid var(--border)",
                    paddingTop: 12,
                    display: "grid",
                    gap: 8,
                  }}
                >
                  <div style={{ fontSize: 12, color: "var(--danger)", fontWeight: 600 }}>
                    Protected Table Removal — In-use tables cannot be removed. Typing the exact table code is required to confirm.
                  </div>
                  <table>
                    <thead>
                      <tr>
                        <th>Table</th>
                        <th>Area</th>
                        <th>Seats</th>
                        <th>Status</th>
                        <th>Action</th>
                      </tr>
                    </thead>
                    <tbody>
                      {allTablesFlat.map((t) => (
                        <tr key={`${t.areaId}-${t.code}`}>
                          <td><strong>{t.code}</strong></td>
                          <td>{t.areaName}</td>
                          <td>{t.capacity}</td>
                          <td>
                            <span className={`badge ${t.occupied ? "badge-nonveg" : "badge-veg"}`}>
                              {t.occupied ? "In Use (Locked)" : "Available"}
                            </span>
                          </td>
                          <td>
                            <button
                              type="button"
                              className="btn btn-sm btn-danger-outline"
                              disabled={t.occupied}
                              onClick={() => deleteTable(t.areaId, t.code)}
                            >
                              {t.occupied ? "In Use" : `Remove ${t.code}`}
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}
        </main>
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
                <div className="kpi-label">Net Taxable Sales</div>
                <div className="kpi-value">{fmt(zReport.netTaxableSales)}</div>
              </div>
              <div className="kpi-card">
                <div className="kpi-label">Restaurant-Payable GST</div>
                <div className="kpi-value">{fmt(zReport.totalTaxCollected)}</div>
              </div>
              <div className="kpi-card">
                <div className="kpi-label">Swiggy / Zomato Settlement Total</div>
                <div className="kpi-value" style={{ color: "var(--primary)" }}>
                  {fmt(zReport.paymentBreakdown.AGGREGATOR_SETTLEMENT)}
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
              <h3 style={{ margin: 0 }}>Bill History ({filteredReportBills.length})</h3>
              {caps.canHardPurge && workspace.bills.length > 0 && reportOutletScope === "CURRENT" && (
                <button className="btn btn-sm btn-danger" onClick={() => handleSuperAdminHardPurge("ALL")}>
                  Super-Admin Hard Purge All
                </button>
              )}
            </div>
            {filteredReportBills.length === 0 ? (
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
                  {filteredReportBills.map((b) => (
                    <tr key={b.id}>
                      <td>{b.issuedAt.replace("T", " ").slice(0, 16)}</td>
                      <td>
                        <strong>{b.outletName || workspace.restaurant.name}</strong>
                        {b.outletGstin && <div style={{ fontSize: 11, color: "var(--muted)" }}>{b.outletGstin}</div>}
                      </td>
                      <td><strong>{b.billNumber}</strong></td>
                      <td>
                        {b.channel}
                        {b.externalOrderId && <div style={{ fontSize: 11, color: "var(--primary)" }}>#{b.externalOrderId}</div>}
                      </td>
                      <td>
                        {b.payments.map((p, idx) => (
                          <div key={idx}>
                            <strong>{p.method === "CREDIT_TAB" ? "CREDIT" : p.method.replace("_", " ")}</strong>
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
                      <td>{fmt(b.calculation.grandTotal)}</td>
                      <td>{b.status === "VOIDED" ? `VOIDED (${b.voidReason})` : "FINALIZED"}</td>
                      <td style={{ display: "flex", gap: 6 }}>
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
        </main>
      )}

      {tab === "settings" && caps.canManageSettings && (
        <SettingsManager workspace={workspace} onUpdate={updateWorkspace} />
      )}

      {previewSlip && (
        <div className="modal-backdrop">
          <div className="panel" style={{ maxWidth: 520, width: "100%", maxHeight: "90vh" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 10 }}>
              <strong>{previewSlip.title}</strong>
              <div style={{ display: "flex", gap: 6 }}>
                <button className="btn btn-sm btn-primary" onClick={() => window.print()}>
                  Print
                </button>
                <button className="btn btn-sm" onClick={() => setPreviewSlip(null)}>
                  Close
                </button>
              </div>
            </div>
            <pre className="receipt-pre">{previewSlip.text}</pre>
            {previewSlip.upiUri && (
              <div style={{ marginTop: 10, fontSize: 12, color: "var(--primary)", wordBreak: "break-all" }}>
                <strong>Dynamic UPI Payment URI:</strong> {previewSlip.upiUri}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
