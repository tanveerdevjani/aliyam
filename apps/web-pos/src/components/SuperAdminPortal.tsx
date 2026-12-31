import React, { useState } from "react";
import { validateTenantSlug } from "@yam/domain-core";
import { buildTaxProfileForConfig, hashPassword } from "../storage";
import type { CloudSyncStatus } from "../cloudSync";
import { DEFAULT_PRINT_SETTINGS, SUPERADMIN_USERNAME, type PlatformState, type RestaurantWorkspace } from "../types";

interface SuperAdminPortalProps {
  platform: PlatformState;
  syncStatus?: CloudSyncStatus;
  onUpdatePlatform: (updater: (prev: PlatformState) => PlatformState) => void;
  onOpenRestaurant: (slug: string) => void;
  onResetAll: () => void;
}

export function SuperAdminPortal({
  platform,
  syncStatus,
  onUpdatePlatform,
  onOpenRestaurant,
  onResetAll,
}: SuperAdminPortalProps) {
  const [authenticated, setAuthenticated] = useState(false);

  // First-time Platform Admin setup state
  const [setupName, setSetupName] = useState("");
  const [setupUser, setSetupUser] = useState("superadmin");
  const [setupPass, setSetupPass] = useState("");
  const [setupConfirm, setSetupConfirm] = useState("");

  // Login state
  const [loginUser, setLoginUser] = useState("");
  const [loginPass, setLoginPass] = useState("");
  const [authError, setAuthError] = useState<string | null>(null);

  // New Client / Restaurant Provisioning form
  const [customerName, setCustomerName] = useState("");
  const [restaurantName, setRestaurantName] = useState("");
  const [slug, setSlug] = useState("");
  const [city, setCity] = useState("");
  const [countryCode, setCountryCode] = useState<"IN" | "AE" | "US">("IN");
  const [gstin, setGstin] = useState("");
  const [fssai, setFssai] = useState("");
  const [upiVpa, setUpiVpa] = useState("");
  const [planCode, setPlanCode] = useState<"FREE_LOCAL" | "BASIC_CLOUD" | "PRO_AGGREGATOR">("BASIC_CLOUD");
  const [ownerName, setOwnerName] = useState("");
  const [ownerUsername, setOwnerUsername] = useState("");
  const [ownerPassword, setOwnerPassword] = useState("");
  const [superPassword, setSuperPassword] = useState("");
  // Changing the superadmin password of an existing restaurant
  const [pwSlug, setPwSlug] = useState<string | null>(null);
  const [pwValue, setPwValue] = useState("");
  const [provisionError, setProvisionError] = useState<string | null>(null);
  const [copiedSlug, setCopiedSlug] = useState<string | null>(null);

  function autoSlug(name: string) {
    return name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 40);
  }

  async function handleCreatePlatformAdmin(e: React.FormEvent) {
    e.preventDefault();
    setAuthError(null);
    if (!setupName.trim() || !setupUser.trim()) return setAuthError("Name and username are required.");
    if (setupPass.length < 6) return setAuthError("Password must be at least 6 characters.");
    if (setupPass !== setupConfirm) return setAuthError("Passwords do not match.");

    const passwordHash = await hashPassword(setupPass);
    onUpdatePlatform((prev) => ({
      ...prev,
      platformAdmin: {
        fullName: setupName.trim(),
        username: setupUser.trim().toLowerCase(),
        passwordHash,
      },
    }));
    setAuthenticated(true);
  }

  async function handlePlatformLogin(e: React.FormEvent) {
    e.preventDefault();
    setAuthError(null);
    const admin = platform.platformAdmin;
    if (!admin) return;
    const hash = await hashPassword(loginPass);
    if (loginUser.trim().toLowerCase() !== admin.username || hash !== admin.passwordHash) {
      return setAuthError("Invalid Super-Admin username or password.");
    }
    setAuthenticated(true);
  }

  async function handleProvisionRestaurant(e: React.FormEvent) {
    e.preventDefault();
    setProvisionError(null);

    if (!customerName.trim() || !restaurantName.trim() || !city.trim()) {
      return setProvisionError("Client name, restaurant name, and city are required.");
    }
    const normalizedSlug = (slug || autoSlug(restaurantName)).trim().toLowerCase();
    const check = validateTenantSlug(normalizedSlug);
    if (!check.valid) return setProvisionError(`URL Slug: ${check.reason}`);
    if (platform.restaurants[normalizedSlug]) {
      return setProvisionError(`A restaurant with slug "${normalizedSlug}" already exists.`);
    }
    if (!ownerName.trim() || !ownerUsername.trim() || ownerPassword.length < 6) {
      return setProvisionError("Owner name, username, and password (min 6 chars) are required.");
    }

    if (ownerUsername.trim().toLowerCase() === SUPERADMIN_USERNAME) {
      return setProvisionError(`"${SUPERADMIN_USERNAME}" is reserved. Choose another owner username.`);
    }
    if (superPassword.length < 6) {
      return setProvisionError("Set a superadmin password (min 6 chars) for this restaurant.");
    }
    if (superPassword === ownerPassword) {
      return setProvisionError("The superadmin password must be different from the owner password.");
    }

    const ownerHash = await hashPassword(ownerPassword);
    const superAdminPasswordHash = await hashPassword(superPassword);
    const taxProfile = buildTaxProfileForConfig({
      countryCode,
      indiaGstMode: "REGULAR",
      gstin: gstin.trim(),
      fssai: fssai.trim(),
    });

    const newWorkspace: RestaurantWorkspace = {
      restaurant: {
        slug: normalizedSlug,
        customerName: customerName.trim(),
        name: restaurantName.trim(),
        city: city.trim(),
        countryCode,
        indiaGstMode: "REGULAR",
        gstin: gstin.trim(),
        fssai: fssai.trim(),
        upiVpa: upiVpa.trim(),
        planCode,
        active: true,
        businessDayCutoffHour: 5,
        billRetentionYears: 6,
        receiptHeader: [city.trim()],
        receiptFooter: ["Thank you for dining with us!"],
        taxProfile,
        kdsEnabled: false,
        printSettings: { ...DEFAULT_PRINT_SETTINGS },
        aggregators: {
          SWIGGY: {
            enabled: true,
            autoAcceptOnlineOrders: true,
            ecoCollectsGst: countryCode === "IN",
          },
          ZOMATO: {
            enabled: true,
            autoAcceptOnlineOrders: true,
            ecoCollectsGst: countryCode === "IN",
          },
        },
      },
      counters: [{ code: "C1", name: "Main Counter 1", isLanHub: true, billSeriesPrefix: "C1" }],
      stations: [{ code: "MAIN", name: "Main Kitchen", sendToKds: true }],
      printers: [
        {
          id: "prt-bill-1",
          name: "Counter Receipt Printer",
          role: "BILLING",
          connectionType: "BROWSER_PRINT",
          paperWidth: "80mm",
          autoCut: true,
          openCashDrawer: false,
        },
        {
          id: "prt-kot-1",
          name: "Main Kitchen Printer",
          role: "KOT_STATION",
          station: "MAIN",
          connectionType: "BROWSER_PRINT",
          paperWidth: "80mm",
          autoCut: true,
          openCashDrawer: false,
        },
      ],
      upiAccounts: upiVpa.trim()
        ? [
            {
              id: `upi-${Date.now()}`,
              alias: "Primary UPI",
              provider: "UPI",
              upiId: upiVpa.trim(),
              bankName: "",
              active: true,
            },
          ]
        : [],
      areas: [],
      tableOrders: {},
      categories: [],
      menuItems: [],
      users: [
        {
          id: `usr-owner-${Date.now()}`,
          fullName: ownerName.trim(),
          username: ownerUsername.trim().toLowerCase(),
          passwordHash: ownerHash,
          pin: "1111",
          role: "OWNER",
          active: true,
        },
      ],
      superAdminPasswordHash,
      kdsTickets: [],
      bills: [],
      cancelledOrders: [],
      rolePermissions: {},
      creditSettlements: [],
      expenses: [],
      customExpenseCategories: [],
      vendors: [],
      kotSeq: 1,
      billSeq: {},
    };

    onUpdatePlatform((prev) => ({
      ...prev,
      restaurants: { ...prev.restaurants, [normalizedSlug]: newWorkspace },
    }));

    setCustomerName("");
    setRestaurantName("");
    setSlug("");
    setCity("");
    setGstin("");
    setFssai("");
    setUpiVpa("");
    setOwnerName("");
    setOwnerUsername("");
    setOwnerPassword("");
    setSuperPassword("");
  }

  async function handleSetSuperPassword(e: React.FormEvent) {
    e.preventDefault();
    if (!pwSlug) return;
    if (pwValue.length < 6) return alert("Password must be at least 6 characters.");
    const slugToUpdate = pwSlug;
    const superAdminPasswordHash = await hashPassword(pwValue);
    onUpdatePlatform((prev) => {
      const rw = prev.restaurants[slugToUpdate];
      if (!rw) return prev;
      return {
        ...prev,
        restaurants: { ...prev.restaurants, [slugToUpdate]: { ...rw, superAdminPasswordHash } },
      };
    });
    setPwSlug(null);
    setPwValue("");
  }

  function copyClientUrl(s: string) {
    const url = `${window.location.origin}/pos/${s}`;
    navigator.clipboard?.writeText(url);
    setCopiedSlug(s);
    setTimeout(() => setCopiedSlug(null), 2000);
  }

  // Step 1: First-time Platform Owner (Super-Admin) registration
  if (!platform.platformAdmin) {
    return (
      <div className="auth-page">
        <div className="auth-card narrow">
          <span className="brand-pill">YAM SOLUTIONS • PLATFORM OWNER SETUP</span>
          <h1 style={{ margin: "12px 0 4px", fontSize: 22 }}>Create Platform Super-Admin</h1>
          <p style={{ margin: "0 0 18px", color: "var(--muted)", fontSize: 13 }}>
            This is your master platform account. From the Super-Admin Dashboard you will onboard
            clients, create their restaurant URLs (<code>/pos/&lt;slug&gt;</code>), and issue their
            initial login credentials.
          </p>
          {syncStatus === "OFFLINE_PENDING" && (
            <div className="alert-error" style={{ marginBottom: 12 }}>
              Cloud API is currently offline — changes will only save locally in this browser until the server is reachable.
            </div>
          )}
          {authError && <div className="alert-error">{authError}</div>}
          <form onSubmit={handleCreatePlatformAdmin} style={{ display: "grid", gap: 12 }}>
            <div className="field">
              <label>Your Full Name *</label>
              <input className="input" placeholder="e.g. Tanveer" value={setupName} onChange={(e) => setSetupName(e.target.value)} />
            </div>
            <div className="field">
              <label>Super-Admin Username *</label>
              <input className="input" value={setupUser} onChange={(e) => setSetupUser(e.target.value)} />
            </div>
            <div className="field">
              <label>Password (min 6 chars) *</label>
              <input className="input" type="password" value={setupPass} onChange={(e) => setSetupPass(e.target.value)} />
            </div>
            <div className="field">
              <label>Confirm Password *</label>
              <input className="input" type="password" value={setupConfirm} onChange={(e) => setSetupConfirm(e.target.value)} />
            </div>
            <button type="submit" className="btn btn-primary" style={{ padding: 10, marginTop: 4 }}>
              Create Super-Admin Account
            </button>
          </form>
        </div>
      </div>
    );
  }

  // Step 2: Platform Super-Admin Login
  if (!authenticated) {
    return (
      <div className="auth-page">
        <div className="auth-card narrow">
          <span className="brand-pill">YAM SOLUTIONS • SUPER-ADMIN</span>
          <h1 style={{ margin: "12px 0 4px", fontSize: 22 }}>Platform Owner Login</h1>
          <p style={{ margin: "0 0 18px", color: "var(--muted)", fontSize: 13 }}>
            Sign in to manage clients, provision restaurants, and access platform controls.
          </p>
          {authError && <div className="alert-error">{authError}</div>}
          <form onSubmit={handlePlatformLogin} style={{ display: "grid", gap: 12 }}>
            <div className="field">
              <label>Super-Admin Username</label>
              <input className="input" autoFocus value={loginUser} onChange={(e) => setLoginUser(e.target.value)} />
            </div>
            <div className="field">
              <label>Password</label>
              <input className="input" type="password" value={loginPass} onChange={(e) => setLoginPass(e.target.value)} />
            </div>
            <button type="submit" className="btn btn-primary" style={{ padding: 10 }}>
              Sign In to Super-Admin Console
            </button>
          </form>
        </div>
      </div>
    );
  }

  const restaurantList = Object.values(platform.restaurants);
  const totalBills = restaurantList.reduce((sum, r) => sum + r.bills.length, 0);

  return (
    <div>
      <header className="topbar">
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <span className="brand-pill">YAM SOLUTIONS • SUPER-ADMIN CONSOLE</span>
          <span style={{ fontSize: 12, color: "var(--muted)" }}>/pos/superadmin</span>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          {syncStatus && syncStatus !== "OFFLINE_DESKTOP" && (
            <span
              className="badge"
              style={{
                background: syncStatus === "SYNCED" ? "#ecfdf5" : syncStatus === "OFFLINE_PENDING" ? "#fef3c7" : "#eff6ff",
                color: syncStatus === "SYNCED" ? "#047857" : syncStatus === "OFFLINE_PENDING" ? "#b45309" : "#1d4ed8",
              }}
            >
              {syncStatus === "SYNCED"
                ? "Cloud Synced"
                : syncStatus === "OFFLINE_PENDING"
                  ? "Offline (Saved Locally)"
                  : "Syncing..."}
            </span>
          )}
          <span className="badge badge-role">{platform.platformAdmin.fullName} (Super Admin)</span>
          <button className="btn btn-sm" onClick={() => setAuthenticated(false)}>
            Sign Out
          </button>
        </div>
      </header>

      <main className="page-wrap" style={{ display: "grid", gap: 16 }}>
        <div className="kpi-grid">
          <div className="kpi-card">
            <div className="kpi-label">Total Onboarded Restaurants</div>
            <div className="kpi-value">{restaurantList.length}</div>
          </div>
          <div className="kpi-card">
            <div className="kpi-label">Active Outlets</div>
            <div className="kpi-value">{restaurantList.filter((r) => r.restaurant.active).length}</div>
          </div>
          <div className="kpi-card">
            <div className="kpi-label">Total Platform Bills</div>
            <div className="kpi-value">{totalBills}</div>
          </div>
        </div>

        {/* Provision New Client / Restaurant */}
        <div className="panel">
          <h3 style={{ margin: "0 0 6px" }}>Onboard New Client / Restaurant</h3>
          <p style={{ margin: "0 0 14px", fontSize: 13, color: "var(--muted)" }}>
            Create a restaurant URL (<code>/pos/&lt;slug&gt;</code>) and initial Owner credentials to
            hand over to your client. Your own login there is always <code>{SUPERADMIN_USERNAME}</code> with the
            password you set below; the client never sees it in their staff list.
          </p>
          {provisionError && <div className="alert-error">{provisionError}</div>}

          <form onSubmit={handleProvisionRestaurant} style={{ display: "grid", gap: 12 }}>
            <div className="form-grid">
              <div className="field">
                <label>Client / Company Name *</label>
                <input
                  className="input"
                  placeholder="e.g. Ajwaa Hospitality"
                  value={customerName}
                  onChange={(e) => setCustomerName(e.target.value)}
                />
              </div>
              <div className="field">
                <label>Restaurant / Outlet Name *</label>
                <input
                  className="input"
                  placeholder="e.g. Ajwaa Restaurant - Pune"
                  value={restaurantName}
                  onChange={(e) => {
                    setRestaurantName(e.target.value);
                    if (!slug) setSlug(autoSlug(e.target.value));
                  }}
                />
              </div>
              <div className="field">
                <label>URL Slug (/pos/&lt;slug&gt;) *</label>
                <input
                  className="input"
                  placeholder="e.g. ajwaapune"
                  value={slug}
                  onChange={(e) => setSlug(e.target.value.toLowerCase())}
                />
              </div>
              <div className="field">
                <label>City *</label>
                <input className="input" placeholder="e.g. Pune" value={city} onChange={(e) => setCity(e.target.value)} />
              </div>
              <div className="field">
                <label>Country & Currency</label>
                <select className="select" value={countryCode} onChange={(e) => setCountryCode(e.target.value as "IN" | "AE" | "US")}>
                  <option value="IN">India (INR ₹)</option>
                  <option value="AE">UAE (AED)</option>
                  <option value="US">United States (USD $)</option>
                </select>
              </div>
              <div className="field">
                <label>Subscription Plan</label>
                <select
                  className="select"
                  value={planCode}
                  onChange={(e) => setPlanCode(e.target.value as "FREE_LOCAL" | "BASIC_CLOUD" | "PRO_AGGREGATOR")}
                >
                  <option value="FREE_LOCAL">Local PC Free Core</option>
                  <option value="BASIC_CLOUD">Cloud Sync & WebApp</option>
                  <option value="PRO_AGGREGATOR">Pro Aggregator & Multi-Outlet</option>
                </select>
              </div>
              <div className="field">
                <label>GSTIN / Tax ID</label>
                <input className="input" value={gstin} onChange={(e) => setGstin(e.target.value.toUpperCase())} />
              </div>
              <div className="field">
                <label>FSSAI (Optional)</label>
                <input className="input" value={fssai} onChange={(e) => setFssai(e.target.value)} />
              </div>
              <div className="field">
                <label>Merchant UPI ID (Optional)</label>
                <input className="input" value={upiVpa} onChange={(e) => setUpiVpa(e.target.value)} />
              </div>
            </div>

            <div className="form-grid" style={{ borderTop: "1px solid var(--border)", paddingTop: 12 }}>
              <div className="field">
                <label>Restaurant Owner Full Name *</label>
                <input className="input" placeholder="Client owner name" value={ownerName} onChange={(e) => setOwnerName(e.target.value)} />
              </div>
              <div className="field">
                <label>Initial Owner Username *</label>
                <input className="input" placeholder="e.g. owner_pune" value={ownerUsername} onChange={(e) => setOwnerUsername(e.target.value)} />
              </div>
              <div className="field">
                <label>Initial Owner Password (min 6 chars) *</label>
                <input className="input" type="password" value={ownerPassword} onChange={(e) => setOwnerPassword(e.target.value)} />
              </div>
              <div className="field">
                <label>Password for "{SUPERADMIN_USERNAME}" (yours, min 6 chars) *</label>
                <input className="input" type="password" autoComplete="new-password" value={superPassword} onChange={(e) => setSuperPassword(e.target.value)} />
              </div>
            </div>

            <div>
              <button type="submit" className="btn btn-primary">
                Create Restaurant & Generate Client URL
              </button>
            </div>
          </form>
        </div>

        {/* All Onboarded Clients / Restaurants */}
        <div className="panel">
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 10 }}>
            <h3 style={{ margin: 0 }}>Managed Restaurants ({restaurantList.length})</h3>
            <button
              className="btn btn-sm btn-danger-outline"
              onClick={() => {
                if (window.confirm("Reset entire platform data (Super-Admin + all restaurants)?")) {
                  onResetAll();
                }
              }}
            >
              Reset Platform
            </button>
          </div>
          {restaurantList.length === 0 ? (
            <p style={{ color: "var(--muted)", margin: 0 }}>
              No restaurants provisioned yet. Create your first client restaurant above.
            </p>
          ) : (
            <table>
              <thead>
                <tr>
                  <th>Client</th>
                  <th>Restaurant</th>
                  <th>Client Access URL</th>
                  <th>Plan</th>
                  <th>Bills</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {restaurantList.map((rw) => {
                  const s = rw.restaurant.slug;
                  return (
                    <tr key={s}>
                      <td>{rw.restaurant.customerName}</td>
                      <td>
                        <strong>{rw.restaurant.name}</strong>
                        <div style={{ fontSize: 11, color: "var(--muted)" }}>
                          {rw.restaurant.city} • {rw.restaurant.countryCode}
                        </div>
                      </td>
                      <td>
                        <code>/pos/{s}</code>
                      </td>
                      <td><span className="badge badge-role">{rw.restaurant.planCode}</span></td>
                      <td>{rw.bills.length}</td>
                      <td style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                        <button className="btn btn-sm btn-primary" onClick={() => onOpenRestaurant(s)}>
                          Open POS
                        </button>
                        <button className="btn btn-sm" onClick={() => copyClientUrl(s)}>
                          {copiedSlug === s ? "Copied!" : "Copy URL"}
                        </button>
                        {pwSlug === s ? (
                          <form onSubmit={handleSetSuperPassword} style={{ display: "flex", gap: 6 }}>
                            <input
                              className="input"
                              type="password"
                              autoFocus
                              autoComplete="new-password"
                              placeholder="New superadmin password"
                              value={pwValue}
                              onChange={(e) => setPwValue(e.target.value)}
                            />
                            <button type="submit" className="btn btn-sm btn-primary">Save</button>
                            <button type="button" className="btn btn-sm" onClick={() => setPwSlug(null)}>Cancel</button>
                          </form>
                        ) : (
                          <button
                            className="btn btn-sm"
                            onClick={() => {
                              setPwSlug(s);
                              setPwValue("");
                            }}
                          >
                            {rw.superAdminPasswordHash ? "Change superadmin password" : "Set superadmin password"}
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      </main>
    </div>
  );
}
