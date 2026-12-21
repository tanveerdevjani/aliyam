import {
  buildDeltaKots,
  buildUpiPaymentUri,
  calculateBill,
  createIndiaGstRegularPreset,
  formatCounterBillNumber,
  generateZReport,
  getIndianFinancialYearCode,
  renderKotSlip,
  renderThermalReceipt,
  SEED_PACK_SCHEMA_VERSION,
  type CustomerSeedPack,
  type FinalizedBill,
  type KotTicket,
  type OrderCartItem,
  type OrderType,
  type PaymentTender,
  type StaffMember,
  type TableReservation,
  type TableStatus,
  type ThermalPaperWidth,
} from "@yam/domain-core";

export interface RestaurantRuntimeState {
  seedPack: CustomerSeedPack;
  upiVpa: string;
  staff: StaffMember[];
  tableStatus: Record<string, TableStatus>;
  reservations: TableReservation[];
  kots: KotTicket[];
  bills: FinalizedBill[];
  nextKotNumber: number;
  counterSequences: Record<string, number>;
}

function createAjwaaSeedPack(): CustomerSeedPack {
  return {
    schemaVersion: SEED_PACK_SCHEMA_VERSION,
    exportedAt: "2026-12-08T09:00:00.000Z",
    restaurant: {
      slug: "ajwaarestaurant",
      name: "Ajwaa Restaurant - Pune",
      city: "Pune",
      countryCode: "IN",
      deploymentMode: "LOCAL_PC_HYBRID",
      billRetentionYears: 6,
      receiptHeader: ["FC Road, Shivajinagar, Pune", "Tel: +91 98220 00001"],
      receiptFooter: ["Thank you for dining with us!", "Powered by YAM Solutions POS"],
    },
    taxProfile: createIndiaGstRegularPreset({
      gstin: "27ABCDE1234F1Z5",
      fssai: "11524001000123",
      pricingMode: "EXCLUSIVE",
    }),
    counters: [
      { code: "C1", name: "Main Counter 1", isLanHub: true, billSeriesPrefix: "C1" },
      { code: "C2", name: "Parcel Counter 2", isLanHub: false, billSeriesPrefix: "C2" },
    ],
    areas: [
      {
        id: "non-ac",
        name: "Non-AC Hall",
        priceListCode: "DEFAULT",
        tables: [
          { code: "T1", capacity: 4 },
          { code: "T2", capacity: 4 },
          { code: "T3", capacity: 6 },
          { code: "T4", capacity: 2 },
        ],
      },
      {
        id: "ac-family",
        name: "AC Family Room",
        priceListCode: "AC",
        tables: [
          { code: "A1", capacity: 4 },
          { code: "A2", capacity: 6 },
          { code: "A3", capacity: 8 },
        ],
      },
    ],
    categories: [
      { id: "starters", name: "Starters", sortOrder: 1 },
      { id: "mains", name: "Main Course", sortOrder: 2 },
      { id: "breads", name: "Breads & Rice", sortOrder: 3 },
      { id: "beverages", name: "Cafe & Beverages", sortOrder: 4 },
    ],
    menuItems: [
      {
        sku: "PNR-TIKKA",
        shortCode: "101",
        name: "Paneer Tikka",
        categoryId: "starters",
        dietaryTag: "VEG",
        kitchenStation: "TANDOOR",
        taxGroupId: "GST_5",
        prices: { DEFAULT: 240, AC: 260, SWIGGY: 290, ZOMATO: 290 },
      },
      {
        sku: "CHK-LOLLIPOP",
        shortCode: "102",
        name: "Chicken Lollipop",
        categoryId: "starters",
        dietaryTag: "NON_VEG",
        kitchenStation: "CHINESE",
        taxGroupId: "GST_5",
        prices: { DEFAULT: 260, AC: 280, SWIGGY: 310, ZOMATO: 310 },
      },
      {
        sku: "PNR-BUTTER",
        shortCode: "201",
        name: "Paneer Butter Masala",
        categoryId: "mains",
        dietaryTag: "VEG",
        kitchenStation: "MAIN",
        taxGroupId: "GST_5",
        prices: { DEFAULT: 280, AC: 300, SWIGGY: 330, ZOMATO: 330 },
      },
      {
        sku: "CHK-BIRYANI",
        shortCode: "202",
        name: "Chicken Dum Biryani",
        categoryId: "mains",
        dietaryTag: "NON_VEG",
        kitchenStation: "MAIN",
        taxGroupId: "GST_5",
        prices: { DEFAULT: 310, AC: 330, SWIGGY: 360, ZOMATO: 360 },
      },
      {
        sku: "BTR-NAAN",
        shortCode: "301",
        name: "Butter Naan",
        categoryId: "breads",
        dietaryTag: "VEG",
        kitchenStation: "TANDOOR",
        taxGroupId: "GST_5",
        prices: { DEFAULT: 55, AC: 60, SWIGGY: 65, ZOMATO: 65 },
      },
      {
        sku: "COLD-COFFEE",
        shortCode: "401",
        name: "Classic Cold Coffee",
        categoryId: "beverages",
        dietaryTag: "VEG",
        kitchenStation: "CAFE_BAR",
        taxGroupId: "GST_5",
        prices: { DEFAULT: 120, AC: 135, SWIGGY: 150, ZOMATO: 150 },
      },
      {
        sku: "MASALA-CHAI",
        shortCode: "402",
        name: "Cutting Masala Chai",
        categoryId: "beverages",
        dietaryTag: "VEG",
        kitchenStation: "CAFE_BAR",
        taxGroupId: "GST_5",
        prices: { DEFAULT: 40, AC: 45, SWIGGY: 55, ZOMATO: 55 },
      },
    ],
  };
}

export class InMemoryPosStore {
  private tenants = new Map<string, RestaurantRuntimeState>();

  constructor() {
    this.seedTenant(createAjwaaSeedPack(), "ajwaarestaurant@upi");
  }

  seedTenant(seedPack: CustomerSeedPack, upiVpa = "merchant@upi"): RestaurantRuntimeState {
    const tableStatus: Record<string, TableStatus> = {};
    for (const area of seedPack.areas) {
      for (const table of area.tables) {
        tableStatus[table.code] = "BLANK";
      }
    }

    const state: RestaurantRuntimeState = {
      seedPack,
      upiVpa,
      staff: [
        { id: "st-1", name: "Owner Admin", role: "OWNER", pin: "1111", active: true },
        { id: "st-2", name: "Ravi (Cashier)", role: "CASHIER", pin: "2222", active: true },
        { id: "st-3", name: "Aarti (Captain)", role: "CAPTAIN", pin: "3333", active: true },
      ],
      tableStatus,
      reservations: [
        {
          id: "res-1",
          guestName: "Deshmukh Family",
          phone: "9822112233",
          partySize: 6,
          tableCode: "A2",
          timeSlot: "20:00",
          status: "BOOKED",
        },
      ],
      kots: [],
      bills: [],
      nextKotNumber: 1,
      counterSequences: {},
    };
    this.tenants.set(seedPack.restaurant.slug, state);
    return state;
  }

  getTenant(slug: string): RestaurantRuntimeState | undefined {
    return this.tenants.get(slug);
  }

  createKots(
    slug: string,
    params: { items: OrderCartItem[]; orderType: OrderType; tableCode?: string; width?: ThermalPaperWidth },
  ) {
    const tenant = this.tenants.get(slug);
    if (!tenant) throw new Error(`Unknown restaurant "${slug}"`);
    const tickets = buildDeltaKots({
      items: params.items,
      orderType: params.orderType,
      tableCode: params.tableCode,
      nextKotNumber: tenant.nextKotNumber,
    });
    tenant.nextKotNumber += tickets.length;
    tenant.kots.push(...tickets);
    if (params.tableCode && tenant.tableStatus[params.tableCode]) {
      tenant.tableStatus[params.tableCode] = "KOT_PRINTED";
    }
    return tickets.map((t) => ({
      ticket: t,
      slip: renderKotSlip(t, params.width ?? "80mm"),
    }));
  }

  finalizeBill(
    slug: string,
    params: {
      counterCode: string;
      orderType: OrderType;
      tableCode?: string;
      cashierName: string;
      items: OrderCartItem[];
      billDiscountAmount?: number;
      serviceChargePercent?: number;
      payments: PaymentTender[];
      width?: ThermalPaperWidth;
    },
  ) {
    const tenant = this.tenants.get(slug);
    if (!tenant) throw new Error(`Unknown restaurant "${slug}"`);

    const counter =
      tenant.seedPack.counters.find((c) => c.code === params.counterCode) ??
      tenant.seedPack.counters[0];

    const calculation = calculateBill(
      {
        lines: params.items.map((i) => ({
          lineId: i.lineId,
          itemName: i.name,
          quantity: i.quantity,
          unitPrice: i.unitPrice,
          taxGroupId: i.taxGroupId,
          discountAmount: i.discountAmount,
          hsnOrSac: i.hsnOrSac,
        })),
        billDiscountAmount: params.billDiscountAmount,
        serviceChargePercent: params.serviceChargePercent,
      },
      tenant.seedPack.taxProfile,
    );

    const fy = getIndianFinancialYearCode(new Date());
    const seqKey = `${counter.code}:${calculation.documentType}:${fy}`;
    const nextSeq = (tenant.counterSequences[seqKey] ?? 0) + 1;
    tenant.counterSequences[seqKey] = nextSeq;

    const billNumber = formatCounterBillNumber({
      counterPrefix: counter.billSeriesPrefix,
      documentType: calculation.documentType,
      financialYearCode: fy,
      sequence: nextSeq,
    });

    const bill: FinalizedBill = {
      id: `bill-${Date.now()}-${nextSeq}`,
      customerId: "cust-ajwaa",
      restaurantId: tenant.seedPack.restaurant.slug,
      counterId: counter.code,
      billNumber,
      documentType: calculation.documentType,
      orderType: params.orderType,
      tableCode: params.tableCode,
      status: "FINALIZED",
      issuedAt: new Date().toISOString(),
      cashierName: params.cashierName,
      calculation,
      payments:
        params.payments.length > 0
          ? params.payments
          : [{ method: "CASH", amount: calculation.grandTotal }],
    };

    tenant.bills.unshift(bill);
    if (params.tableCode && tenant.tableStatus[params.tableCode]) {
      tenant.tableStatus[params.tableCode] = "BLANK";
    }

    const receiptText = renderThermalReceipt({
      bill,
      restaurantName: tenant.seedPack.restaurant.name,
      headerLines: tenant.seedPack.restaurant.receiptHeader,
      footerLines: tenant.seedPack.restaurant.receiptFooter,
      taxProfile: tenant.seedPack.taxProfile,
      width: params.width ?? "80mm",
    });

    const upiUri = buildUpiPaymentUri({
      vpa: tenant.upiVpa,
      payeeName: tenant.seedPack.restaurant.name,
      amount: calculation.grandTotal,
      billNumber,
    });

    return { bill, receiptText, upiUri };
  }

  voidBill(slug: string, billId: string, reason: string, voidedBy: string): FinalizedBill {
    const tenant = this.tenants.get(slug);
    if (!tenant) throw new Error(`Unknown restaurant "${slug}"`);
    const bill = tenant.bills.find((b) => b.id === billId);
    if (!bill) throw new Error(`Bill "${billId}" not found`);
    if (!reason.trim()) throw new Error("Void reason is mandatory");
    bill.status = "VOIDED";
    bill.voidReason = reason.trim();
    bill.voidedBy = voidedBy;
    return bill;
  }

  getZReport(slug: string) {
    const tenant = this.tenants.get(slug);
    if (!tenant) throw new Error(`Unknown restaurant "${slug}"`);
    return generateZReport(tenant.bills);
  }
}
