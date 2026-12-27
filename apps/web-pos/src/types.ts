import type {
  CreditSettlement,
  CustomExpenseCategory,
  DailyExpense,
  DeliveryInfo,
  ExpenseVendor,
  FinalizedBill,
  IndiaGstMode,
  OrderCartItem,
  OrderType,
  StationConfig,
  TaxProfile,
  ThermalPaperWidth,
  UpiAccount,
} from "@yam/domain-core";

export type UserRole =
  | "SUPER_ADMIN"
  | "OWNER"
  | "MANAGER"
  | "CASHIER"
  | "CAPTAIN"
  | "KITCHEN";

export interface UserAccount {
  id: string;
  fullName: string;
  username: string;
  passwordHash: string;
  pin: string;
  role: UserRole;
  active: boolean;
}

export interface PlatformAdminAccount {
  fullName: string;
  username: string;
  passwordHash: string;
}

export interface CounterConfig {
  code: string;
  name: string;
  isLanHub: boolean;
  billSeriesPrefix: string;
}

export interface TableConfig {
  code: string;
  capacity: number;
}

export interface AreaConfig {
  id: string;
  name: string;
  priceListCode: string;
  tables: TableConfig[];
}

export interface CategoryConfig {
  id: string;
  name: string;
  sortOrder: number;
}

export interface MenuItemConfig {
  sku: string;
  shortCode: string;
  name: string;
  categoryId: string;
  dietaryTag: "VEG" | "NON_VEG" | "EGG" | "VEGAN" | "JAIN";
  kitchenStation: string;
  taxGroupId: string;
  /** MRP items (e.g. Water Bottle ₹20) carry no additional GST */
  isMrp?: boolean;
  prices: {
    DEFAULT: number;
    AC: number;
    SWIGGY: number;
    ZOMATO: number;
  };
}

export interface PrinterConfig {
  id: string;
  name: string;
  role: "BILLING" | "KOT_STATION";
  station?: string; // e.g. "MAIN", "TANDOOR", "CAFE_BAR"
  connectionType: "BROWSER_PRINT" | "LAN_TCP_9100" | "USB_SPOOLER";
  ipAddress?: string;
  port?: number;
  paperWidth: ThermalPaperWidth;
  autoCut: boolean;
  openCashDrawer: boolean;
}

export interface AggregatorChannelConfig {
  enabled: boolean;
  /** Online mode: auto-accept incoming webhook orders from Swiggy/Zomato */
  autoAcceptOnlineOrders: boolean;
  /** India CGST Sec 9(5): Swiggy/Zomato collects GST directly; POS does not charge/guess GST or commission */
  ecoCollectsGst: boolean;
}

export interface UrbanPiperConfig {
  enabled: boolean;
  environment: "staging" | "production";
  username: string;
  apiKey: string;
  locationRefId: string;
  /** Cloud API base URL, e.g. https://aliyamtechnologies.in or http://localhost:4000 */
  cloudApiBaseUrl: string;
  lastMenuSyncAt?: string;
}

export interface LiveOnlineOrder {
  id: string;
  externalOrderId: string;
  urbanPiperOrderId?: string;
  channel: "SWIGGY" | "ZOMATO" | "ONDC";
  status: "RELAYED" | "CONFIRMED" | "REJECTED" | "READY" | "RIDER_ASSIGNED" | "PICKED_UP" | "DELIVERED";
  customerName: string;
  customerPhone?: string;
  instructions?: string;
  rejectionReason?: string;
  items: Array<{
    sku: string;
    name: string;
    quantity: number;
    unitPrice: number;
    modifiers?: string[];
  }>;
  subtotal: number;
  packagingCharge: number;
  taxAmount: number;
  grandTotal: number;
  receivedAt: string;
  kotNumbers?: number[];
}

export interface KdsTicket {
  id: string;
  outletSlug: string;
  kotNumber: number;
  station: string;
  orderType: OrderType | "SWIGGY" | "ZOMATO";
  externalOrderId?: string;
  tableCode?: string;
  status: "NEW" | "PREPARING" | "READY" | "BUMPED";
  createdAt: string;
  items: Array<{
    id: string;
    name: string;
    qty: number;
    note?: string;
    done: boolean;
  }>;
}

export type OrderChannel = "SWIGGY" | "ZOMATO" | "TAKEAWAY" | "DELIVERY";

export interface ExtendedBill extends FinalizedBill {
  outletSlug: string;
  outletName: string;
  outletGstin?: string;
  channel: "DINE_IN" | "COUNTER_TOKEN" | OrderChannel;
  /** Swiggy / Zomato Order ID (from online webhook or entered manually in offline mode) */
  externalOrderId?: string;
  entryMode?: "ONLINE_WEBHOOK" | "MANUAL_OFFLINE";
  /** Section the table belongs to; two sections may both have a "T1" */
  areaName?: string;
  /** Key in tableOrders the bill came from, used when an owner reopens it */
  orderKey?: string;
  /** Original cart, needed to reopen the bill for editing */
  orderItems?: OrderCartItem[];
  billDiscount?: number;
  settledAt?: string;
  /** Every time an owner reopened this bill after it was finalized */
  editLog?: Array<{ at: string; by: string; previousTotal: number }>;
}

export interface RestaurantConfig {
  slug: string;
  customerName: string;
  name: string;
  city: string;
  countryCode: "IN" | "AE" | "US";
  indiaGstMode: IndiaGstMode;
  gstin: string;
  fssai: string;
  upiVpa: string;
  planCode: "FREE_LOCAL" | "BASIC_CLOUD" | "PRO_AGGREGATOR";
  active: boolean;
  /** Business day rollover cutoff hour (0–23). Default 5 => 05:00 AM to next day 05:00 AM */
  businessDayCutoffHour: number;
  billRetentionYears: number;
  receiptHeader: string[];
  receiptFooter: string[];
  taxProfile: TaxProfile;
  aggregators: {
    SWIGGY: AggregatorChannelConfig;
    ZOMATO: AggregatorChannelConfig;
  };
  urbanPiper?: UrbanPiperConfig;
  /** false = no kitchen screen, so every KOT is printed automatically */
  kdsEnabled: boolean;
}

export interface TableOrderState {
  channel: "DINE_IN" | OrderChannel;
  /** Dine-in only */
  tableCode?: string;
  areaId?: string;
  areaName?: string;
  /** Swiggy/Zomato order ID */
  externalOrderId?: string;
  delivery?: DeliveryInfo;
  items: OrderCartItem[];
  billDiscount: number;
  status: "RUNNING" | "KOT_PRINTED";
  openedAt: string;
  /** Bill already given to the customer, payment mode not known yet. Not a sale until settled. */
  pendingBill?: ExtendedBill;
  /** An owner unlocked the printed bill for changes */
  reopened?: boolean;
}

export interface RestaurantWorkspace {
  restaurant: RestaurantConfig;
  counters: CounterConfig[];
  stations: StationConfig[];
  printers: PrinterConfig[];
  upiAccounts: UpiAccount[];
  areas: AreaConfig[];
  /** Keyed by tableKey(areaId, code) for tables, channelOrderKey() for Swiggy/Zomato/Takeaway/Delivery */
  tableOrders: Record<string, TableOrderState>;
  categories: CategoryConfig[];
  menuItems: MenuItemConfig[];
  users: UserAccount[];
  /** Password for the fixed "superadmin" login. Deliberately not part of users, so no screen lists it. */
  superAdminPasswordHash?: string;
  kdsTickets: KdsTicket[];
  liveOrders?: LiveOnlineOrder[];
  bills: ExtendedBill[];
  creditSettlements: CreditSettlement[];
  expenses: DailyExpense[];
  customExpenseCategories: CustomExpenseCategory[];
  vendors: ExpenseVendor[];
  kotSeq: number;
  billSeq: Record<string, number>;
}

export interface PlatformState {
  platformAdmin: PlatformAdminAccount | null;
  restaurants: Record<string, RestaurantWorkspace>;
}

export const SUPERADMIN_USERNAME = "superadmin";

export const ORDER_CHANNELS: Array<{ channel: OrderChannel; label: string }> = [
  { channel: "SWIGGY", label: "Swiggy" },
  { channel: "ZOMATO", label: "Zomato" },
  { channel: "TAKEAWAY", label: "Takeaway" },
  { channel: "DELIVERY", label: "Delivery" },
];

export function tableKey(areaId: string, code: string): string {
  return `TBL::${areaId}::${code}`;
}

export function channelOrderKey(channel: OrderChannel): string {
  return `CH::${channel}::${Date.now()}`;
}

export function isAggregator(channel: string): boolean {
  return channel === "SWIGGY" || channel === "ZOMATO";
}

export function isUrbanPiperConfigured(r: RestaurantConfig): boolean {
  const up = r.urbanPiper;
  return Boolean(up?.enabled && up.username.trim() && up.apiKey.trim());
}

/** Roles an owner can hand out. Superadmin is never listed; Cashier only exists on older accounts. */
export const ASSIGNABLE_ROLES: UserRole[] = ["OWNER", "MANAGER", "CAPTAIN", "KITCHEN"];

export interface RoleCapabilities {
  label: string;
  description: string;
  canViewDashboard: boolean;
  canBill: boolean;
  canUseKds: boolean;
  canManageMenu: boolean;
  canManageTables: boolean;
  canManageStaff: boolean;
  canManageSettings: boolean;
  canViewReports: boolean;
  canManageExpenses: boolean;
  canManageCredit: boolean;
  /** Print and settle bills */
  canPrintBill: boolean;
  /** Void or change a bill after printing, and remove items already sent to the kitchen */
  canVoidBill: boolean;
  canHardPurge: boolean;
}

export const ROLE_MATRIX: Record<UserRole, RoleCapabilities> = {
  SUPER_ADMIN: {
    label: "Super Admin",
    description: "Platform owner: multi-client provisioning, full restaurant control, and permanent hard purge.",
    canViewDashboard: true,
    canBill: true,
    canUseKds: true,
    canManageMenu: true,
    canManageTables: true,
    canManageStaff: true,
    canManageSettings: true,
    canViewReports: true,
    canManageExpenses: true,
    canManageCredit: true,
    canPrintBill: true,
    canVoidBill: true,
    canHardPurge: true,
  },
  OWNER: {
    label: "Restaurant Owner",
    description: "Full restaurant control: dashboard, menu, pricing, tables, printers, staff, GST/aggregators, reports, expenses, credit, void.",
    canViewDashboard: true,
    canBill: true,
    canUseKds: true,
    canManageMenu: true,
    canManageTables: true,
    canManageStaff: true,
    canManageSettings: true,
    canViewReports: true,
    canManageExpenses: true,
    canManageCredit: true,
    canPrintBill: true,
    canVoidBill: true,
    canHardPurge: false,
  },
  MANAGER: {
    label: "Outlet Manager",
    description: "Operations: dashboard, billing, bill printing, expenses, credit ledger and reports.",
    canViewDashboard: true,
    canBill: true,
    canUseKds: true,
    canManageMenu: false,
    canManageTables: false,
    canManageStaff: false,
    canManageSettings: false,
    canViewReports: true,
    canManageExpenses: true,
    canManageCredit: true,
    canPrintBill: true,
    canVoidBill: false,
    canHardPurge: false,
  },
  CASHIER: {
    label: "Billing Cashier",
    description: "Counter billing, KOT generation, credit settlement, daily expenses, and payment settlement.",
    canViewDashboard: false,
    canBill: true,
    canUseKds: true,
    canManageMenu: false,
    canManageTables: false,
    canManageStaff: false,
    canManageSettings: false,
    canViewReports: false,
    canManageExpenses: true,
    canManageCredit: true,
    canPrintBill: true,
    canVoidBill: false,
    canHardPurge: false,
  },
  CAPTAIN: {
    label: "Floor Captain",
    description: "Table selection and sending Kitchen Order Tickets (KOT).",
    canViewDashboard: false,
    canBill: true,
    canUseKds: true,
    canManageMenu: false,
    canManageTables: false,
    canManageStaff: false,
    canManageSettings: false,
    canViewReports: false,
    canManageExpenses: false,
    canManageCredit: false,
    canPrintBill: false,
    canVoidBill: false,
    canHardPurge: false,
  },
  KITCHEN: {
    label: "Kitchen / KDS",
    description: "Kitchen Display System: view incoming KOTs, tick dishes, mark Preparing / Ready / Bumped.",
    canViewDashboard: false,
    canBill: false,
    canUseKds: true,
    canManageMenu: false,
    canManageTables: false,
    canManageStaff: false,
    canManageSettings: false,
    canViewReports: false,
    canManageExpenses: false,
    canManageCredit: false,
    canPrintBill: false,
    canVoidBill: false,
    canHardPurge: false,
  },
};
