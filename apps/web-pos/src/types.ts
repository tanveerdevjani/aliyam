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
  PrintSize,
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
  /** KOT printers only: a station code, or "ALL" */
  station?: string;
  connectionType: "BROWSER_PRINT" | "LAN_TCP_9100" | "USB_SPOOLER";
  /** USB_SPOOLER: name of the printer in Windows */
  windowsPrinterName?: string;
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
  voidedAt?: string;
  /** Every time this bill was reopened after printing. Older entries have no reason or items. */
  editLog?: BillEdit[];
}

export interface BillEdit {
  at: string;
  by: string;
  previousTotal: number;
  reason?: string;
  /** What was on the bill before the change, e.g. "2 x Tea, 1 x Dosa" */
  previousItems?: string;
}

/** An order cancelled before any bill was printed. Printed bills are kept as VOIDED bills instead. */
export interface CancelledOrder {
  id: string;
  at: string;
  by: string;
  reason: string;
  channel: string;
  tableCode?: string;
  areaName?: string;
  externalOrderId?: string;
  items: string;
  total: number;
}

export interface PrintSettings {
  /** Paper used when printing through the browser; direct printers have their own width */
  paperWidth: ThermalPaperWidth;
  billSize: PrintSize;
  kotSize: PrintSize;
  /** Also print KOTs that go to the kitchen display */
  printKotWithKds: boolean;
  /** Leave the time (not the date) off bills made between these hours */
  hideTimeEnabled: boolean;
  hideTimeFrom: string;
  hideTimeTo: string;
}

export const DEFAULT_PRINT_SETTINGS: PrintSettings = {
  paperWidth: "80mm",
  billSize: "NORMAL",
  kotSize: "NORMAL",
  printKotWithKds: false,
  hideTimeEnabled: false,
  hideTimeFrom: "23:00",
  hideTimeTo: "07:00",
};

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
  printSettings: PrintSettings;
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
  cancelledOrders: CancelledOrder[];
  /** Superadmin's changes to the standard role permissions */
  rolePermissions: RolePermissions;
  creditSettlements: CreditSettlement[];
  expenses: DailyExpense[];
  customExpenseCategories: CustomExpenseCategory[];
  vendors: ExpenseVendor[];
  /** Next KOT number on business day kotDate; numbering restarts at 1 every day */
  kotSeq: number;
  kotDate?: string;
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

/** What the superadmin can switch on or off per role. Hard purge is never on this list. */
export const EDITABLE_PERMISSIONS = [
  { key: "canViewDashboard", label: "Dashboard" },
  { key: "canBill", label: "Take Orders" },
  { key: "canPrintBill", label: "Print / Settle Bill" },
  { key: "canVoidBill", label: "Edit / Void Bill" },
  { key: "canUseKds", label: "Kitchen Display" },
  { key: "canManageMenu", label: "Menu" },
  { key: "canManageTables", label: "Tables" },
  { key: "canViewReports", label: "Reports" },
  { key: "canManageExpenses", label: "Expenses" },
  { key: "canManageCredit", label: "Credit" },
  { key: "canManageStaff", label: "Staff" },
  { key: "canManageSettings", label: "Settings" },
] as const;

export type EditablePermission = (typeof EDITABLE_PERMISSIONS)[number]["key"];
export type RolePermissions = Partial<Record<UserRole, Partial<Record<EditablePermission, boolean>>>>;

/** Standard permissions of a role plus this restaurant's changes. Superadmin always has everything. */
export function getCapabilities(workspace: RestaurantWorkspace, role: UserRole): RoleCapabilities {
  if (role === "SUPER_ADMIN") return ROLE_MATRIX.SUPER_ADMIN;
  const caps = { ...ROLE_MATRIX[role] };
  for (const { key } of EDITABLE_PERMISSIONS) {
    const changed = workspace.rolePermissions[role]?.[key];
    if (typeof changed === "boolean") caps[key] = changed;
  }
  return caps;
}
