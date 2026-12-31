import React, { useMemo, useState } from "react";
import {
  buildDeltaKots,
  calculateBill,
  formatCurrency,
  formatDailyBillNumber,
  formatLocalDateTime,
  getAddedTaxes,
  getBillDateCode,
  type DeliveryInfo,
  type OrderCartItem,
  type OrderType,
  type PaymentMethod,
  type PaymentTender,
} from "@yam/domain-core";
import { askReason, billPage, describeItems, kotPage, nextKot, tableLabel } from "../billing";
import type { PrintSlip } from "../printing";
import {
  channelOrderKey,
  isAggregator,
  ORDER_CHANNELS,
  tableKey,
  type AreaConfig,
  type CancelledOrder,
  type ExtendedBill,
  type KdsTicket,
  type MenuItemConfig,
  type OrderChannel,
  type RestaurantWorkspace,
  type RoleCapabilities,
  type TableOrderState,
  type UserAccount,
} from "../types";

interface BillingViewProps {
  workspace: RestaurantWorkspace;
  currentUser: UserAccount;
  caps: RoleCapabilities;
  counterCode: string;
  /** Order to open straight away (a bill the owner just reopened) */
  initialOrderKey: string | null;
  onUpdate: (updater: (prev: RestaurantWorkspace) => RestaurantWorkspace) => void;
  onPrint: (slip: PrintSlip) => void;
}

type SplitMethod = "CASH" | "UPI" | "CARD" | "CREDIT_TAB";
type PayMode = "UNKNOWN" | SplitMethod | "SPLIT";

const PAY_MODES: Array<{ mode: PayMode; label: string }> = [
  { mode: "UNKNOWN", label: "Not Known Yet" },
  { mode: "CASH", label: "Cash" },
  { mode: "UPI", label: "UPI" },
  { mode: "CARD", label: "Card" },
  { mode: "CREDIT_TAB", label: "Credit" },
  { mode: "SPLIT", label: "Partial / Split" },
];

const SPLIT_METHODS: Array<{ method: SplitMethod; label: string }> = [
  { method: "CASH", label: "Cash" },
  { method: "UPI", label: "UPI" },
  { method: "CARD", label: "Card" },
  { method: "CREDIT_TAB", label: "Credit" },
];

const EMPTY_SPLIT: Record<SplitMethod, string> = { CASH: "", UPI: "", CARD: "", CREDIT_TAB: "" };

const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

function isInUse(order: TableOrderState | undefined): order is TableOrderState {
  return Boolean(order && (order.items.length > 0 || order.pendingBill));
}

function TableIcon() {
  return (
    <svg width="42" height="42" viewBox="0 0 48 48" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <ellipse cx="24" cy="19" rx="16" ry="6" />
      <path d="M24 25v14M16 41h16M5 25v14M5 33h7v6M43 25v14M43 33h-7v6" />
    </svg>
  );
}

function BagIcon() {
  return (
    <svg width="42" height="42" viewBox="0 0 48 48" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M10 16h28l3 26H7l3-26z" />
      <path d="M17 21v-7a7 7 0 0 1 14 0v7" />
    </svg>
  );
}

export function BillingView({
  workspace,
  currentUser,
  caps,
  counterCode,
  initialOrderKey,
  onUpdate,
  onPrint,
}: BillingViewProps) {
  const restaurant = workspace.restaurant;
  const fmt = (n: number) => formatCurrency(n, restaurant.taxProfile.currency);

  const [open, setOpen] = useState<{ key: string; base: TableOrderState } | null>(() => {
    const base = initialOrderKey ? workspace.tableOrders[initialOrderKey] : undefined;
    return initialOrderKey && base ? { key: initialOrderKey, base } : null;
  });
  const [listChannel, setListChannel] = useState<OrderChannel | null>(null);
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState("ALL");
  const [notice, setNotice] = useState<string | null>(null);

  const [payMode, setPayMode] = useState<PayMode>("UNKNOWN");
  const [split, setSplit] = useState(EMPTY_SPLIT);
  const [upiId, setUpiId] = useState("");
  const [creditName, setCreditName] = useState("");
  const [creditPhone, setCreditPhone] = useState("");

  const order = open ? workspace.tableOrders[open.key] ?? open.base : null;
  const aggregator = order ? isAggregator(order.channel) : false;
  const locked = Boolean(order?.pendingBill && !order.reopened);
  const canEditItems = Boolean(order) && !locked && (!order?.pendingBill || caps.canVoidBill);

  const activeUpi = workspace.upiAccounts.filter((u) => u.active);
  const chosenUpi = activeUpi.find((u) => u.id === upiId) ?? activeUpi[0];

  function priceFor(item: MenuItemConfig, areaId: string | undefined): number {
    const area = workspace.areas.find((a) => a.id === areaId);
    return area?.priceListCode === "AC" ? item.prices.AC || item.prices.DEFAULT : item.prices.DEFAULT;
  }

  const calc = useMemo(() => {
    if (!order) return null;
    if (order.pendingBill && !order.reopened) return order.pendingBill.calculation;
    return calculateBill(
      {
        lines: order.items
          .filter((i) => i.quantity > 0)
          .map((i) => ({
            lineId: i.lineId,
            itemName: i.name,
            quantity: i.quantity,
            unitPrice: i.unitPrice,
            taxGroupId: i.taxGroupId,
            discountAmount: i.discountAmount,
            hsnOrSac: i.hsnOrSac,
            isMrp: i.isMrp,
            kitchenStation: i.kitchenStation,
          })),
        billDiscountAmount: order.billDiscount,
      },
      restaurant.taxProfile,
    );
  }, [order, restaurant.taxProfile]);

  const visibleItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    return workspace.menuItems.filter(
      (m) =>
        (category === "ALL" || m.categoryId === category) &&
        (!q ||
          m.name.toLowerCase().includes(q) ||
          m.shortCode.toLowerCase().includes(q) ||
          m.sku.toLowerCase().includes(q)),
    );
  }, [workspace.menuItems, search, category]);

  const knownCreditCustomers = useMemo(() => {
    const map = new Map<string, string>();
    for (const b of workspace.bills) {
      if (b.creditCustomer && !map.has(b.creditCustomer.phone)) {
        map.set(b.creditCustomer.phone, b.creditCustomer.name);
      }
    }
    return Array.from(map, ([phone, name]) => ({ phone, name })).slice(0, 5);
  }, [workspace.bills]);

  function resetPanel() {
    setPayMode("UNKNOWN");
    setSplit(EMPTY_SPLIT);
    setCreditName("");
    setCreditPhone("");
    setSearch("");
    setCategory("ALL");
    setNotice(null);
  }

  function openOrder(key: string, base: TableOrderState) {
    resetPanel();
    setListChannel(null);
    setOpen({ key, base });
  }

  function openTable(area: AreaConfig, code: string) {
    openOrder(tableKey(area.id, code), {
      channel: "DINE_IN",
      tableCode: code,
      areaId: area.id,
      areaName: area.name,
      items: [],
      billDiscount: 0,
      status: "RUNNING",
      openedAt: new Date().toISOString(),
    });
  }

  function newChannelOrder(channel: OrderChannel) {
    openOrder(channelOrderKey(channel), {
      channel,
      items: [],
      billDiscount: 0,
      status: "RUNNING",
      openedAt: new Date().toISOString(),
    });
  }

  function goBack() {
    // Do not leave behind an order that never got any items
    if (open && workspace.tableOrders[open.key] && !isInUse(workspace.tableOrders[open.key])) {
      const key = open.key;
      onUpdate((prev) => {
        const next = { ...prev.tableOrders };
        delete next[key];
        return { ...prev, tableOrders: next };
      });
    }
    resetPanel();
    setOpen(null);
  }

  function patchOrder(change: (o: TableOrderState) => TableOrderState) {
    if (!open) return;
    const { key, base } = open;
    onUpdate((prev) => ({
      ...prev,
      tableOrders: { ...prev.tableOrders, [key]: change(prev.tableOrders[key] ?? base) },
    }));
  }

  function addItem(sku: string) {
    if (!order || !canEditItems) return;
    const item = workspace.menuItems.find((m) => m.sku === sku);
    if (!item) return;
    const price = priceFor(item, order.areaId);
    patchOrder((o) => ({
      ...o,
      items: o.items.some((i) => i.sku === sku)
        ? o.items.map((i) => (i.sku === sku ? { ...i, quantity: i.quantity + 1 } : i))
        : [
            ...o.items,
            {
              lineId: `${sku}-${Date.now()}`,
              sku,
              name: item.name,
              quantity: 1,
              unitPrice: isAggregator(o.channel) ? 0 : price,
              taxGroupId: item.taxGroupId,
              isMrp: item.isMrp,
              kitchenStation: item.kitchenStation,
              kotPrintedQty: 0,
            },
          ],
    }));
  }

  function canReduce(item: OrderCartItem): boolean {
    return canEditItems && item.quantity > 0 && (caps.canVoidBill || item.quantity > item.kotPrintedQty);
  }

  function reduceItem(item: OrderCartItem) {
    if (!canReduce(item)) return;
    patchOrder((o) => ({
      ...o,
      items: o.items
        .map((i) => (i.lineId === item.lineId ? { ...i, quantity: i.quantity - 1 } : i))
        // A line the kitchen already has stays at 0 until the cancel KOT goes out
        .filter((i) => i.quantity > 0 || i.kotPrintedQty > 0),
    }));
  }

  function setDelivery(field: keyof DeliveryInfo, value: string) {
    patchOrder((o) => ({
      ...o,
      delivery: { ...(o.delivery ?? { name: "", phone: "", address: "" }), [field]: value },
    }));
  }

  /** Moves the running order, or the printed bill waiting for payment, to a free table. */
  function switchTable(newKey: string) {
    if (!open || !order || order.channel !== "DINE_IN") return;
    const area = workspace.areas.find((a) => a.tables.some((t) => tableKey(a.id, t.code) === newKey));
    const table = area?.tables.find((t) => tableKey(area.id, t.code) === newKey);
    if (!area || !table) return;

    // A printed bill keeps the prices the customer has already seen
    const items = order.pendingBill
      ? order.items
      : order.items.map((i) => {
          const menuItem = workspace.menuItems.find((m) => m.sku === i.sku);
          const wasListPrice = menuItem && i.unitPrice === priceFor(menuItem, order.areaId);
          return menuItem && wasListPrice ? { ...i, unitPrice: priceFor(menuItem, area.id) } : i;
        });
    const pricesChange = items.some((i, idx) => i.unitPrice !== order.items[idx].unitPrice);
    const oldLabel = tableLabel(order);
    const moved: TableOrderState = {
      ...order,
      tableCode: table.code,
      areaId: area.id,
      areaName: area.name,
      items,
      pendingBill: order.pendingBill && {
        ...order.pendingBill,
        tableCode: table.code,
        areaName: area.name,
        orderKey: newKey,
      },
    };
    const newLabel = tableLabel(moved);
    if (
      !window.confirm(
        `Move this order from ${oldLabel} to ${newLabel}?${pricesChange ? ` Prices change to the ${area.name} prices.` : ""}`,
      )
    ) {
      return;
    }
    const oldKey = open.key;
    onUpdate((prev) => {
      const tableOrders = { ...prev.tableOrders, [newKey]: moved };
      delete tableOrders[oldKey];
      return {
        ...prev,
        tableOrders,
        // The kitchen must bring the food to the new table
        kdsTickets: prev.kdsTickets.map((k) =>
          k.status !== "BUMPED" && k.orderType === "DINE_IN" && k.tableCode === oldLabel
            ? { ...k, tableCode: newLabel }
            : k,
        ),
      };
    });
    setOpen({ key: newKey, base: moved });
    setNotice(`Moved from ${oldLabel} to ${newLabel}.`);
  }

  function requireOrderId(): boolean {
    if (aggregator && !order?.externalOrderId?.trim()) {
      alert("Please enter the Swiggy / Zomato order ID first.");
      return false;
    }
    return true;
  }

  function sendKot() {
    if (!order || !open || !canEditItems || !requireOrderId()) return;
    const kotStart = nextKot(workspace);
    const orderType: OrderType =
      order.channel === "SWIGGY" || order.channel === "ZOMATO" ? "DELIVERY" : order.channel;
    const kots = buildDeltaKots({
      items: order.items,
      orderType,
      tableCode: tableLabel(order),
      nextKotNumber: kotStart.number,
    }).map((k) =>
      aggregator ? { ...k, channel: order.channel, externalOrderId: order.externalOrderId?.trim() } : k,
    );
    if (kots.length === 0) {
      alert("No new items to send to the kitchen.");
      return;
    }
    // Taking every item off is a cancellation, so it needs a reason like any other
    const nothingLeft = order.items.every((i) => i.quantity <= 0);
    if (nothingLeft && order.pendingBill) {
      alert("Use Cancel order to void this bill.");
      return;
    }
    const cancelReason = nothingLeft ? askReason("All items were removed, so this order is cancelled. Reason:") : null;
    if (nothingLeft && !cancelReason) return;

    const goesToScreen = (station: string) =>
      restaurant.kdsEnabled &&
      (workspace.stations.find((s) => s.code.toUpperCase() === station.toUpperCase())?.sendToKds ?? true);
    const screenKots = kots.filter((k) => goesToScreen(k.station));
    const paperKots = kots.filter((k) => restaurant.printSettings.printKotWithKds || !goesToScreen(k.station));

    const tickets: KdsTicket[] = screenKots.map((k) => ({
      id: `${k.kotId}-${Date.now()}`,
      outletSlug: restaurant.slug,
      kotNumber: k.kotNumber,
      station: k.station,
      orderType: order.channel,
      externalOrderId: order.externalOrderId?.trim() || undefined,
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

    const { key, base } = open;
    onUpdate((prev) => {
      const cur = prev.tableOrders[key] ?? base;
      const tableOrders = { ...prev.tableOrders };
      if (cancelReason) {
        delete tableOrders[key];
      } else {
        tableOrders[key] = {
          ...cur,
          status: "KOT_PRINTED",
          items: cur.items
            .filter((i) => i.quantity > 0)
            .map((i) => ({ ...i, kotPrintedQty: i.quantity })),
        };
      }
      return {
        ...prev,
        kotSeq: kotStart.number + kots.length,
        kotDate: kotStart.date,
        kdsTickets: [...tickets, ...prev.kdsTickets],
        tableOrders,
        cancelledOrders: cancelReason
          ? [cancelledEntry(order, cancelReason, "kotPrintedQty"), ...prev.cancelledOrders]
          : prev.cancelledOrders,
      };
    });

    setNotice(
      `KOT #${kots.map((k) => k.kotNumber).join(", #")} sent to ${[
        screenKots.length > 0 ? "the kitchen display" : "",
        paperKots.length > 0 ? "the printer" : "",
      ]
        .filter(Boolean)
        .join(" and ")}.`,
    );
    if (paperKots.length > 0) {
      onPrint({
        title: `KOT #${paperKots.map((k) => k.kotNumber).join(", #")}`,
        pages: paperKots.map((k) => kotPage(workspace, k)),
      });
    }
    if (cancelReason) {
      resetPanel();
      setOpen(null);
    }
  }

  function cancelledEntry(o: TableOrderState, reason: string, qty: "quantity" | "kotPrintedQty"): CancelledOrder {
    const items = o.items.map((i) => ({ name: i.name, quantity: i[qty], unitPrice: i.unitPrice }));
    return {
      id: `cancel-${Date.now()}`,
      at: new Date().toISOString(),
      by: currentUser.fullName,
      reason,
      channel: o.channel,
      tableCode: o.tableCode,
      areaName: o.areaName,
      externalOrderId: o.externalOrderId?.trim() || undefined,
      items: describeItems(items),
      total: round2(items.reduce((s, i) => s + i.quantity * i.unitPrice, 0)),
    };
  }

  /** Tenders for the chosen mode, or null after telling the user what is missing. */
  function collectPayments(total: number): PaymentTender[] | null {
    const amounts: Array<[PaymentMethod, number]> =
      payMode === "SPLIT"
        ? SPLIT_METHODS.map(({ method }): [PaymentMethod, number] => [method, round2(Number(split[method]) || 0)]).filter(
            ([, amount]) => amount > 0,
          )
        : [[payMode as PaymentMethod, total]];

    if (payMode === "SPLIT") {
      const sum = round2(amounts.reduce((s, [, amount]) => s + amount, 0));
      if (Math.abs(sum - total) > 0.005 || SPLIT_METHODS.some(({ method }) => Number(split[method]) < 0)) {
        alert(`The amounts add up to ${fmt(sum)} but the bill is ${fmt(total)}.`);
        return null;
      }
    }
    if (amounts.some(([m]) => m === "CREDIT_TAB") && (!creditName.trim() || !creditPhone.trim())) {
      alert("Please enter the customer name and phone number for the credit amount.");
      return null;
    }
    return amounts.map(([method, amount]) =>
      method === "UPI"
        ? {
            method,
            amount,
            upiAccountId: chosenUpi?.id,
            upiAlias: chosenUpi?.alias,
            upiId: chosenUpi?.upiId,
            upiProvider: chosenUpi?.provider,
            upiBankName: chosenUpi?.bankName,
          }
        : { method, amount },
    );
  }

  function completeOrder() {
    if (!order || !open || !calc || !caps.canPrintBill) return;
    if (order.reopened && !caps.canVoidBill) return;
    const items = order.items.filter((i) => i.quantity > 0);
    if (items.length === 0) {
      alert("Add at least one item first.");
      return;
    }
    if (!requireOrderId()) return;
    if (
      !locked &&
      order.items.some((i) => i.quantity !== i.kotPrintedQty) &&
      !window.confirm("Some changes were not sent to the kitchen. Continue without a KOT?")
    ) {
      return;
    }

    const unknown = !aggregator && payMode === "UNKNOWN";
    const payments: PaymentTender[] | null = aggregator
      ? [{ method: "AGGREGATOR_SETTLEMENT", amount: 0, reference: `${order.channel}:${order.externalOrderId?.trim()}` }]
      : unknown
        ? []
        : collectPayments(calc.grandTotal);
    if (!payments) return;

    const now = new Date();
    const pending = order.pendingBill;
    const dateCode = getBillDateCode(now, restaurant.businessDayCutoffHour ?? 5);
    const prefix = order.channel === "SWIGGY" ? "SWG-" : order.channel === "ZOMATO" ? "ZMT-" : "";
    const seqKey = `DAY:${prefix}${dateCode}`;
    const nextSeq = (workspace.billSeq[seqKey] ?? 0) + 1;
    const credit = payments.find((p) => p.method === "CREDIT_TAB");

    const bill: ExtendedBill = {
      id: pending?.id ?? `bill-${now.getTime()}`,
      customerId: restaurant.customerName,
      restaurantId: restaurant.slug,
      outletSlug: restaurant.slug,
      outletName: restaurant.name,
      outletGstin: restaurant.gstin || undefined,
      counterId: pending?.counterId ?? counterCode,
      billNumber: pending?.billNumber ?? `${prefix}${formatDailyBillNumber(dateCode, nextSeq)}`,
      documentType: calc.documentType,
      orderType: order.channel === "SWIGGY" || order.channel === "ZOMATO" ? "DELIVERY" : order.channel,
      channel: order.channel,
      externalOrderId: order.externalOrderId?.trim() || undefined,
      entryMode: aggregator ? "MANUAL_OFFLINE" : undefined,
      tableCode: order.tableCode,
      areaName: order.areaName,
      delivery:
        order.channel === "DELIVERY" && Object.values(order.delivery ?? {}).some((v) => v?.trim())
          ? order.delivery
          : undefined,
      status: "FINALIZED",
      issuedAt: pending?.issuedAt ?? now.toISOString(),
      settledAt: unknown ? undefined : now.toISOString(),
      cashierName: currentUser.fullName,
      calculation: calc,
      payments,
      creditCustomer: credit ? { name: creditName.trim(), phone: creditPhone.trim() } : undefined,
      creditStatus: credit ? "PENDING" : undefined,
      creditPaidAmount: credit ? 0 : undefined,
      orderKey: open.key,
      orderItems: items,
      billDiscount: order.billDiscount,
      editLog: pending?.editLog,
    };

    const { key, base } = open;
    onUpdate((prev) => {
      const tableOrders = { ...prev.tableOrders };
      if (unknown) {
        tableOrders[key] = {
          ...(prev.tableOrders[key] ?? base),
          items,
          pendingBill: bill,
          reopened: false,
        };
      } else {
        delete tableOrders[key];
      }
      return {
        ...prev,
        tableOrders,
        billSeq: pending ? prev.billSeq : { ...prev.billSeq, [seqKey]: nextSeq },
        bills: unknown ? prev.bills : [bill, ...prev.bills],
      };
    });

    onPrint({
      title: aggregator
        ? `${order.channel} order ${bill.externalOrderId}`
        : `Bill ${bill.billNumber}${unknown ? " (payment pending)" : ""}`,
      pages: [billPage(workspace, bill)],
    });
    resetPanel();
    setOpen(null);
  }

  function unlockPrintedBill() {
    if (!caps.canVoidBill || !order?.pendingBill) return;
    const reason = askReason(`Bill ${order.pendingBill.billNumber} was already given to the customer. Reason for changing it:`);
    if (!reason) return;
    patchOrder((o) =>
      o.pendingBill
        ? {
            ...o,
            reopened: true,
            pendingBill: {
              ...o.pendingBill,
              editLog: [
                ...(o.pendingBill.editLog ?? []),
                {
                  at: new Date().toISOString(),
                  by: currentUser.fullName,
                  previousTotal: o.pendingBill.calculation.grandTotal,
                  reason,
                  previousItems: describeItems(o.items),
                },
              ],
            },
          }
        : o,
    );
  }

  const canCancelOrder =
    isInUse(order ?? undefined) &&
    (caps.canVoidBill || (!order?.pendingBill && !order?.items.some((i) => i.kotPrintedQty > 0)));

  function cancelOrder() {
    if (!order || !open || !canCancelOrder) return;
    const pending = order.pendingBill;
    const reason = askReason(
      pending
        ? `Bill ${pending.billNumber} will be kept as VOIDED. Reason:`
        : "Cancel this order and remove all its items? Reason:",
    );
    if (!reason) return;
    const key = open.key;
    onUpdate((prev) => {
      const tableOrders = { ...prev.tableOrders };
      delete tableOrders[key];
      return {
        ...prev,
        tableOrders,
        bills: pending
          ? [
              {
                ...pending,
                status: "VOIDED",
                voidReason: reason,
                voidedBy: currentUser.fullName,
                voidedAt: new Date().toISOString(),
              },
              ...prev.bills,
            ]
          : prev.bills,
        cancelledOrders: pending
          ? prev.cancelledOrders
          : [cancelledEntry(order, reason, "quantity"), ...prev.cancelledOrders],
      };
    });
    resetPanel();
    setOpen(null);
  }

  // ---------------------------------------------------------------- Floor: all tables
  if (!order || !open || !calc) {
    const channels = ORDER_CHANNELS.filter(
      ({ channel }) =>
        (channel !== "SWIGGY" && channel !== "ZOMATO") || restaurant.aggregators[channel].enabled,
    );
    const openByChannel = (channel: OrderChannel) =>
      Object.entries(workspace.tableOrders).filter(([, o]) => o.channel === channel && isInUse(o));

    return (
      <main className="page-wrap" style={{ display: "grid", gap: 16 }}>
        <section className="panel">
          <h3 style={{ margin: 0 }}>Swiggy, Zomato, Takeaway &amp; Delivery</h3>
          <div className="floor-grid">
            {channels.map(({ channel, label }) => {
              const count = openByChannel(channel).length;
              return (
                <button
                  key={channel}
                  type="button"
                  className={`floor-tile ${count > 0 ? "in-use" : "available"}`}
                  onClick={() => (count > 0 ? setListChannel(channel) : newChannelOrder(channel))}
                >
                  <BagIcon />
                  <strong>{label}</strong>
                  <span>{count > 0 ? `${count} open order${count > 1 ? "s" : ""}` : "New order"}</span>
                </button>
              );
            })}
          </div>

          {listChannel && (
            <div className="channel-orders">
              <button type="button" className="btn btn-primary" onClick={() => newChannelOrder(listChannel)}>
                + New {ORDER_CHANNELS.find((c) => c.channel === listChannel)?.label} order
              </button>
              {openByChannel(listChannel).map(([key, o]) => (
                <button key={key} type="button" className="btn" onClick={() => openOrder(key, o)}>
                  {o.externalOrderId ? `#${o.externalOrderId}` : o.delivery?.name || o.delivery?.phone || "Order"}
                  {" • "}
                  {formatLocalDateTime(o.openedAt).slice(11)}
                  {" • "}
                  {o.items.reduce((s, i) => s + i.quantity, 0)} item(s)
                  {o.pendingBill ? " • Payment pending" : ""}
                </button>
              ))}
              <button type="button" className="btn" onClick={() => setListChannel(null)}>
                Close
              </button>
            </div>
          )}
        </section>

        {workspace.areas.every((a) => a.tables.length === 0) && (
          <section className="panel" style={{ color: "var(--muted)" }}>
            No dining tables yet.
            {caps.canManageTables ? " Add them in Settings, under Tables & Areas." : " Ask the owner to add them."}
          </section>
        )}

        {workspace.areas
          .filter((a) => a.tables.length > 0)
          .map((area) => {
            const used = area.tables.filter((t) => isInUse(workspace.tableOrders[tableKey(area.id, t.code)])).length;
            return (
              <section key={area.id} className="panel">
                <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
                  <h3 style={{ margin: 0 }}>{area.name}</h3>
                  <span style={{ fontSize: 13, color: "var(--muted)" }}>
                    {used} in use • {area.tables.length - used} available
                  </span>
                </div>
                <div className="floor-grid">
                  {area.tables.map((t) => {
                    const o = workspace.tableOrders[tableKey(area.id, t.code)];
                    const used = isInUse(o);
                    return (
                      <button
                        key={t.code}
                        type="button"
                        className={`floor-tile ${used ? "in-use" : "available"}`}
                        onClick={() => openTable(area, t.code)}
                      >
                        <TableIcon />
                        <strong>{t.code}</strong>
                        <span>
                          {!used
                            ? `Available • ${t.capacity} seats`
                            : o.pendingBill
                              ? "Payment pending"
                              : o.status === "KOT_PRINTED"
                                ? "In use • KOT sent"
                                : "In use"}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </section>
            );
          })}
      </main>
    );
  }

  // ---------------------------------------------------------------- One order
  const title =
    order.channel === "DINE_IN"
      ? `Table ${tableLabel(order)}`
      : ORDER_CHANNELS.find((c) => c.channel === order.channel)?.label;
  const addedTaxes = getAddedTaxes(calc);
  const needsUpi = payMode === "UPI" || (payMode === "SPLIT" && Number(split.UPI) > 0);
  const needsCustomer = payMode === "CREDIT_TAB" || (payMode === "SPLIT" && Number(split.CREDIT_TAB) > 0);
  const splitLeft = round2(
    calc.grandTotal - SPLIT_METHODS.reduce((s, { method }) => s + (Number(split[method]) || 0), 0),
  );

  return (
    <main className="pos-grid">
      <div className="panel order-bar">
        <button type="button" className="btn" onClick={goBack}>
          ← Back to tables
        </button>
        <strong style={{ fontSize: 17 }}>{title}</strong>
        {order.channel === "DINE_IN" && isInUse(order) && (
          <select
            className="select"
            style={{ width: "auto" }}
            aria-label="Switch table"
            value=""
            onChange={(e) => switchTable(e.target.value)}
          >
            <option value="">Switch table...</option>
            {workspace.areas.map((area) => {
              const free = area.tables.filter((t) => !isInUse(workspace.tableOrders[tableKey(area.id, t.code)]));
              return free.length === 0 ? null : (
                <optgroup key={area.id} label={area.name}>
                  {free.map((t) => (
                    <option key={t.code} value={tableKey(area.id, t.code)}>
                      {t.code} ({t.capacity} seats)
                    </option>
                  ))}
                </optgroup>
              );
            })}
          </select>
        )}
      </div>

      <section className="panel order-panel">
        {notice && <div className="notice-ok">{notice}</div>}

        {locked && order.pendingBill && (
          <div className="notice-warn">
            <strong>Bill {order.pendingBill.billNumber} printed, payment pending.</strong>
            <div>Record how the customer paid to close it.</div>
            {caps.canVoidBill && (
              <button type="button" className="btn btn-sm" style={{ marginTop: 6 }} onClick={unlockPrintedBill}>
                Change items on this bill
              </button>
            )}
          </div>
        )}
        {order.reopened && (
          <div className="notice-warn">
            Editing bill <strong>{order.pendingBill?.billNumber}</strong>. It keeps the same number.
          </div>
        )}

        {aggregator && (
          <div className="field">
            <label>{title} order ID *</label>
            <input
              className="input"
              placeholder={order.channel === "SWIGGY" ? "e.g. SWG-19482736" : "e.g. ZMT-88271625"}
              value={order.externalOrderId ?? ""}
              onChange={(e) => {
                const value = e.target.value;
                patchOrder((o) => ({ ...o, externalOrderId: value }));
              }}
            />
          </div>
        )}

        {order.channel === "DELIVERY" && (
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
            <div className="field">
              <label>Customer name</label>
              <input
                className="input"
                disabled={!canEditItems}
                value={order.delivery?.name ?? ""}
                onChange={(e) => setDelivery("name", e.target.value)}
              />
            </div>
            <div className="field">
              <label>Phone</label>
              <input
                className="input"
                type="tel"
                disabled={!canEditItems}
                value={order.delivery?.phone ?? ""}
                onChange={(e) => setDelivery("phone", e.target.value)}
              />
            </div>
            <div className="field" style={{ gridColumn: "1 / -1" }}>
              <label>Address</label>
              <textarea
                className="textarea"
                rows={2}
                disabled={!canEditItems}
                value={order.delivery?.address ?? ""}
                onChange={(e) => setDelivery("address", e.target.value)}
              />
            </div>
          </div>
        )}

        <div style={{ flex: 1, overflowY: "auto", minHeight: 120 }}>
          {order.items.length === 0 ? (
            <p style={{ color: "var(--muted)", fontSize: 13 }}>Tap menu items to add them.</p>
          ) : (
            <table>
              <thead>
                <tr>
                  <th>Item</th>
                  <th>Qty</th>
                  {!aggregator && <th>Amt</th>}
                </tr>
              </thead>
              <tbody>
                {order.items.map((i) => (
                  <tr key={i.lineId}>
                    <td>
                      <strong>{i.name}</strong>
                      <div style={{ fontSize: 11, color: "var(--muted)" }}>
                        {i.quantity === i.kotPrintedQty ? "Sent to kitchen" : "Not sent yet"}
                      </div>
                    </td>
                    <td style={{ whiteSpace: "nowrap" }}>
                      <button
                        type="button"
                        className="btn btn-sm"
                        aria-label={`Remove one ${i.name}`}
                        disabled={!canReduce(i)}
                        title={
                          canEditItems && !canReduce(i) ? "Already sent to kitchen: only the owner can remove it" : undefined
                        }
                        onClick={() => reduceItem(i)}
                      >
                        -
                      </button>{" "}
                      {i.quantity}{" "}
                      <button
                        type="button"
                        className="btn btn-sm"
                        aria-label={`Add one ${i.name}`}
                        disabled={!canEditItems}
                        onClick={() =>
                          patchOrder((o) => ({
                            ...o,
                            items: o.items.map((x) =>
                              x.lineId === i.lineId ? { ...x, quantity: x.quantity + 1 } : x,
                            ),
                          }))
                        }
                      >
                        +
                      </button>
                    </td>
                    {!aggregator && <td>{fmt(i.quantity * i.unitPrice)}</td>}
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>

        <div style={{ borderTop: "1px solid var(--border)", paddingTop: 10, display: "grid", gap: 8 }}>
          {!aggregator && (
            <>
              {addedTaxes.length > 0 && (
                <div className="sum-row">
                  <span>Subtotal</span>
                  <span>{fmt(calc.subtotal)}</span>
                </div>
              )}
              {caps.canPrintBill && (
                <div className="sum-row">
                  <span>Discount</span>
                  <input
                    className="input"
                    type="number"
                    min={0}
                    style={{ width: 90, padding: "4px 8px" }}
                    disabled={!canEditItems}
                    value={order.billDiscount}
                    onChange={(e) => {
                      const value = Math.max(0, Number(e.target.value) || 0);
                      patchOrder((o) => ({ ...o, billDiscount: value }));
                    }}
                  />
                </div>
              )}
              {addedTaxes.map((t) => (
                <div key={t.code} className="sum-row" style={{ color: "var(--muted)" }}>
                  <span>
                    {t.name} ({t.ratePercent}%)
                  </span>
                  <span>{fmt(t.amount)}</span>
                </div>
              ))}
              <div className="sum-row" style={{ fontSize: 18, fontWeight: 700 }}>
                <span>Total</span>
                <span style={{ color: "var(--success)" }}>{fmt(calc.grandTotal)}</span>
              </div>
            </>
          )}

          {!locked && (
            <button type="button" className="btn btn-primary" disabled={!canEditItems} onClick={sendKot}>
              Send KOT
            </button>
          )}

          {caps.canPrintBill && !aggregator && (
            <>
              <div className="pay-grid">
                {PAY_MODES.filter((p) => !locked || p.mode !== "UNKNOWN").map((p) => (
                  <button
                    key={p.mode}
                    type="button"
                    className={`btn btn-sm ${payMode === p.mode ? "btn-active" : ""}`}
                    onClick={() => setPayMode(p.mode)}
                  >
                    {p.label}
                  </button>
                ))}
              </div>

              {payMode === "SPLIT" && (
                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
                  {SPLIT_METHODS.map(({ method, label }) => (
                    <div key={method} className="field">
                      <label>{label} amount</label>
                      <input
                        className="input"
                        type="number"
                        min={0}
                        step="0.01"
                        value={split[method]}
                        onChange={(e) => setSplit((s) => ({ ...s, [method]: e.target.value }))}
                      />
                    </div>
                  ))}
                  <div style={{ gridColumn: "1 / -1", fontSize: 13, fontWeight: 600 }}>
                    {splitLeft === 0 ? "Amounts match the bill." : `Remaining: ${fmt(splitLeft)}`}
                  </div>
                </div>
              )}

              {needsUpi && activeUpi.length > 0 && (
                <div className="field">
                  <label>UPI account that received it</label>
                  <select className="select" value={chosenUpi?.id} onChange={(e) => setUpiId(e.target.value)}>
                    {activeUpi.map((u) => (
                      <option key={u.id} value={u.id}>
                        {u.alias} ({u.upiId})
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {needsCustomer && (
                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
                  <div className="field">
                    <label>Customer name *</label>
                    <input className="input" value={creditName} onChange={(e) => setCreditName(e.target.value)} />
                  </div>
                  <div className="field">
                    <label>Customer phone *</label>
                    <input
                      className="input"
                      type="tel"
                      value={creditPhone}
                      onChange={(e) => setCreditPhone(e.target.value)}
                    />
                  </div>
                  <div style={{ gridColumn: "1 / -1", display: "flex", gap: 6, flexWrap: "wrap" }}>
                    {knownCreditCustomers.map((c) => (
                      <button
                        key={c.phone}
                        type="button"
                        className="btn btn-sm"
                        onClick={() => {
                          setCreditName(c.name);
                          setCreditPhone(c.phone);
                        }}
                      >
                        {c.name} ({c.phone})
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </>
          )}

          {caps.canPrintBill && (
            <button
              type="button"
              className="btn btn-success"
              style={{ padding: 11 }}
              disabled={locked && payMode === "UNKNOWN"}
              onClick={completeOrder}
            >
              {aggregator
                ? `Record ${title} order`
                : payMode === "UNKNOWN"
                  ? locked
                    ? "Choose how the customer paid"
                    : "Print bill, settle later"
                  : "Settle & print bill"}
            </button>
          )}
          {canCancelOrder && (
            <button type="button" className="btn btn-sm btn-danger-outline" onClick={cancelOrder}>
              Cancel order
            </button>
          )}
        </div>
      </section>

      <section className="panel">
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
          <input
            className="input"
            style={{ flex: 1, minWidth: 180 }}
            placeholder="Search item or shortcode, then Enter"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && visibleItems.length > 0) {
                addItem(visibleItems[0].sku);
                setSearch("");
              }
            }}
          />
        </div>

        <div style={{ display: "flex", gap: 6, marginTop: 10, flexWrap: "wrap" }}>
          {[{ id: "ALL", name: "All" }, ...workspace.categories].map((c) => (
            <button
              key={c.id}
              type="button"
              className={`btn btn-sm ${category === c.id ? "btn-active" : ""}`}
              onClick={() => setCategory(c.id)}
            >
              {c.name}
            </button>
          ))}
        </div>

        {workspace.menuItems.length === 0 && (
          <p style={{ color: "var(--muted)" }}>No menu items yet. The owner can add them in Menu &amp; Prices.</p>
        )}
        <div className="menu-grid">
          {visibleItems.map((item) => (
            <button
              key={item.sku}
              type="button"
              className="item-card"
              disabled={!canEditItems}
              onClick={() => addItem(item.sku)}
            >
              <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 4 }}>
                <span className={`badge ${item.dietaryTag === "NON_VEG" ? "badge-nonveg" : "badge-veg"}`}>
                  {item.dietaryTag}
                </span>
                <span style={{ color: "var(--muted)", fontSize: 11 }}>
                  {item.shortCode ? `#${item.shortCode}` : ""}
                </span>
              </div>
              <div style={{ fontWeight: 600, fontSize: 14 }}>{item.name}</div>
              {!aggregator && (
                <div style={{ color: "var(--primary)", marginTop: 6, fontWeight: 700 }}>
                  {fmt(priceFor(item, order.areaId))}
                </div>
              )}
            </button>
          ))}
        </div>
      </section>
    </main>
  );
}
