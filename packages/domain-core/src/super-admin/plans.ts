export type PlanCode = "FREE_LOCAL" | "BASIC_CLOUD" | "PRO_AGGREGATOR";

export interface PlanEntitlements {
  code: PlanCode;
  name: string;
  annualPriceInrExTax: number;
  maxCountersPerRestaurant: number;
  features: {
    localPcOffline: boolean;
    cloudSyncBackup: boolean;
    webAppAccess: boolean;
    customDomain: boolean;
    aggregatorsSwiggyZomato: boolean;
    kdsAndCaptainApp: boolean;
    multiRestaurantRollup: boolean;
    tallyExport: boolean;
  };
}

export const PLATFORM_PLANS: Record<PlanCode, PlanEntitlements> = {
  FREE_LOCAL: {
    code: "FREE_LOCAL",
    name: "Local PC Free Core",
    annualPriceInrExTax: 0,
    maxCountersPerRestaurant: 2,
    features: {
      localPcOffline: true,
      cloudSyncBackup: false,
      webAppAccess: false,
      customDomain: false,
      aggregatorsSwiggyZomato: false,
      kdsAndCaptainApp: false,
      multiRestaurantRollup: false,
      tallyExport: true,
    },
  },
  BASIC_CLOUD: {
    code: "BASIC_CLOUD",
    name: "Cloud Sync & WebApp",
    annualPriceInrExTax: 4999,
    maxCountersPerRestaurant: 5,
    features: {
      localPcOffline: true,
      cloudSyncBackup: true,
      webAppAccess: true,
      customDomain: true,
      aggregatorsSwiggyZomato: false,
      kdsAndCaptainApp: true,
      multiRestaurantRollup: true,
      tallyExport: true,
    },
  },
  PRO_AGGREGATOR: {
    code: "PRO_AGGREGATOR",
    name: "Pro Aggregator & Multi-Outlet",
    annualPriceInrExTax: 9999,
    maxCountersPerRestaurant: 20,
    features: {
      localPcOffline: true,
      cloudSyncBackup: true,
      webAppAccess: true,
      customDomain: true,
      aggregatorsSwiggyZomato: true,
      kdsAndCaptainApp: true,
      multiRestaurantRollup: true,
      tallyExport: true,
    },
  },
};
