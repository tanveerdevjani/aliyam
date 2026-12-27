import React, { useState } from "react";
import type { IndiaGstMode, StationConfig, ThermalPaperWidth, UpiAccount } from "@yam/domain-core";
import { buildTaxProfileForConfig, normalizeWorkspace } from "../storage";
import { TablesSettings } from "./TablesSettings";
import type { AggregatorChannelConfig, PrinterConfig, RestaurantWorkspace, UrbanPiperConfig } from "../types";

const UPI_PROVIDERS = [
  "PhonePe",
  "Google Pay",
  "Paytm",
  "BharatPe",
  "BHIM",
  "Amazon Pay",
  "Bank QR",
  "Other",
];

interface SettingsManagerProps {
  workspace: RestaurantWorkspace;
  onUpdate: (updater: (prev: RestaurantWorkspace) => RestaurantWorkspace) => void;
}

export function SettingsManager({ workspace, onUpdate }: SettingsManagerProps) {
  const r = workspace.restaurant;
  const [name, setName] = useState(r.name);
  const [city, setCity] = useState(r.city);
  const [countryCode, setCountryCode] = useState<"IN" | "AE" | "US">(r.countryCode);
  const [indiaGstMode, setIndiaGstMode] = useState<IndiaGstMode>(r.indiaGstMode);
  const [gstin, setGstin] = useState(r.gstin);
  const [fssai, setFssai] = useState(r.fssai);
  const [upiVpa, setUpiVpa] = useState(r.upiVpa);
  const [cutoffHour, setCutoffHour] = useState(r.businessDayCutoffHour ?? 5);
  const [retentionYears, setRetentionYears] = useState(r.billRetentionYears);
  const [headerText, setHeaderText] = useState(r.receiptHeader.join("\n"));
  const [footerText, setFooterText] = useState(r.receiptFooter.join("\n"));
  const [swiggyCfg, setSwiggyCfg] = useState<AggregatorChannelConfig>(r.aggregators.SWIGGY);
  const [zomatoCfg, setZomatoCfg] = useState<AggregatorChannelConfig>(r.aggregators.ZOMATO);

  const [newCounterName, setNewCounterName] = useState("");
  const [prtName, setPrtName] = useState("");
  const [prtRole, setPrtRole] = useState<"BILLING" | "KOT_STATION">("KOT_STATION");
  const [prtStation, setPrtStation] = useState("TANDOOR");
  const [prtConn, setPrtConn] = useState<PrinterConfig["connectionType"]>("LAN_TCP_9100");
  const [prtIp, setPrtIp] = useState("192.168.1.50");
  const [prtWidth, setPrtWidth] = useState<ThermalPaperWidth>("80mm");
  const [prtDrawer, setPrtDrawer] = useState(false);

  // Multiple UPI QR Accounts state
  const [upiAlias, setUpiAlias] = useState("");
  const [upiProvider, setUpiProvider] = useState("PhonePe");
  const [upiIdInput, setUpiIdInput] = useState("");
  const [upiBankName, setUpiBankName] = useState("");
  const [upiActive, setUpiActive] = useState(true);
  const [upiError, setUpiError] = useState<string | null>(null);

  // Preparation Counters / Kitchen Stations state
  const [stCode, setStCode] = useState("");
  const [stName, setStName] = useState("");
  const [stSendToKds, setStSendToKds] = useState(false);

  // UrbanPiper Integration & Bulk Menu Sync state
  const [upConfig, setUpConfig] = useState<UrbanPiperConfig>(
    r.urbanPiper ?? {
      enabled: false,
      environment: "staging",
      username: "",
      apiKey: "",
      locationRefId: r.slug,
      cloudApiBaseUrl: typeof window !== "undefined" ? window.location.origin : "",
    },
  );
  const [upSyncStatus, setUpSyncStatus] = useState<string | null>(null);
  const [upSyncing, setUpSyncing] = useState(false);

  const [savedNotice, setSavedNotice] = useState(false);

  function handleSaveSettings(e: React.FormEvent) {
    e.preventDefault();
    const taxProfile = buildTaxProfileForConfig({
      countryCode,
      indiaGstMode,
      gstin: gstin.trim(),
      fssai: fssai.trim(),
    });
    onUpdate((prev) => normalizeWorkspace({
      ...prev,
      restaurant: {
        ...prev.restaurant,
        name: name.trim() || prev.restaurant.name,
        city: city.trim() || prev.restaurant.city,
        countryCode,
        indiaGstMode,
        gstin: gstin.trim(),
        fssai: fssai.trim(),
        upiVpa: upiVpa.trim(),
        businessDayCutoffHour: Math.max(0, Math.min(23, Number(cutoffHour) || 0)),
        billRetentionYears: Math.max(1, Number(retentionYears) || 6),
        receiptHeader: headerText.split("\n").map((s) => s.trim()).filter(Boolean),
        receiptFooter: footerText.split("\n").map((s) => s.trim()).filter(Boolean),
        taxProfile,
        aggregators: { SWIGGY: swiggyCfg, ZOMATO: zomatoCfg },
      },
    }));
    setSavedNotice(true);
    setTimeout(() => setSavedNotice(false), 2500);
  }

  function addCounter(e: React.FormEvent) {
    e.preventDefault();
    if (!newCounterName.trim()) return;
    const code = `C${workspace.counters.length + 1}`;
    onUpdate((prev) => ({
      ...prev,
      counters: [
        ...prev.counters,
        { code, name: newCounterName.trim(), isLanHub: false, billSeriesPrefix: code },
      ],
    }));
    setNewCounterName("");
  }

  function addPrinter(e: React.FormEvent) {
    e.preventDefault();
    if (!prtName.trim()) return;
    const p: PrinterConfig = {
      id: `prt-${Date.now()}`,
      name: prtName.trim(),
      role: prtRole,
      station: prtRole === "KOT_STATION" ? prtStation.trim().toUpperCase() || "MAIN" : undefined,
      connectionType: prtConn,
      ipAddress: prtConn === "LAN_TCP_9100" ? prtIp.trim() : undefined,
      port: prtConn === "LAN_TCP_9100" ? 9100 : undefined,
      paperWidth: prtWidth,
      autoCut: true,
      openCashDrawer: prtDrawer,
    };
    onUpdate((prev) => ({ ...prev, printers: [...prev.printers, p] }));
    setPrtName("");
  }

  function deletePrinter(id: string) {
    onUpdate((prev) => ({ ...prev, printers: prev.printers.filter((p) => p.id !== id) }));
  }

  function addUpiAccount(e: React.FormEvent) {
    e.preventDefault();
    setUpiError(null);
    if (!upiAlias.trim() || !upiIdInput.trim()) {
      setUpiError("Alias and UPI ID are required.");
      return;
    }
    const nextAcc: UpiAccount = {
      id: `upi-${Date.now()}`,
      alias: upiAlias.trim(),
      provider: upiProvider,
      upiId: upiIdInput.trim(),
      bankName: upiBankName.trim(),
      active: upiActive,
    };
    onUpdate((prev) => ({
      ...prev,
      upiAccounts: [...prev.upiAccounts, nextAcc],
    }));
    setUpiAlias("");
    setUpiIdInput("");
    setUpiBankName("");
    setUpiActive(true);
  }

  function toggleUpiActive(id: string) {
    onUpdate((prev) => ({
      ...prev,
      upiAccounts: prev.upiAccounts.map((u) => (u.id === id ? { ...u, active: !u.active } : u)),
    }));
  }

  function deleteUpiAccount(id: string) {
    if (!window.confirm("Remove this UPI account? Past bills will keep its recorded details.")) return;
    onUpdate((prev) => ({
      ...prev,
      upiAccounts: prev.upiAccounts.filter((u) => u.id !== id),
    }));
  }

  function addStation(e: React.FormEvent) {
    e.preventDefault();
    const code = stCode.trim().toUpperCase().replace(/[^A-Z0-9_]+/g, "_");
    const label = stName.trim() || code;
    if (!code) return;
    if (workspace.stations.some((s) => s.code === code)) {
      alert(`Station code "${code}" already exists.`);
      return;
    }
    const nextStation: StationConfig = { code, name: label, sendToKds: stSendToKds };
    onUpdate((prev) => ({
      ...prev,
      stations: [...prev.stations, nextStation],
    }));
    setStCode("");
    setStName("");
    setStSendToKds(false);
  }

  function toggleStationKds(code: string) {
    onUpdate((prev) => ({
      ...prev,
      stations: prev.stations.map((s) => (s.code === code ? { ...s, sendToKds: !s.sendToKds } : s)),
    }));
  }

  function deleteStation(code: string) {
    if (code === "MAIN") {
      alert("MAIN kitchen station cannot be removed.");
      return;
    }
    if (!window.confirm(`Remove station "${code}"?`)) return;
    onUpdate((prev) => ({
      ...prev,
      stations: prev.stations.filter((s) => s.code !== code),
    }));
  }

  function toggleKds() {
    const turnOff = r.kdsEnabled;
    const openTickets = workspace.kdsTickets.filter((k) => k.status !== "BUMPED").length;
    if (
      turnOff &&
      openTickets > 0 &&
      !window.confirm(`${openTickets} KOT(s) are still open on the kitchen display. Close them and turn it off?`)
    ) {
      return;
    }
    onUpdate((prev) => ({
      ...prev,
      restaurant: { ...prev.restaurant, kdsEnabled: !turnOff },
      kdsTickets: turnOff ? prev.kdsTickets.map((k) => ({ ...k, status: "BUMPED" })) : prev.kdsTickets,
    }));
  }

  function exportJsonBackup() {
    const { superAdminPasswordHash: _hidden, ...backup } = workspace;
    const blob = new Blob([JSON.stringify(backup, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${workspace.restaurant.slug}-${new Date().toISOString().slice(0, 10)}.pospack.json`;
    a.click();
    URL.revokeObjectURL(url);
  }

  function importJsonBackup(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result)) as RestaurantWorkspace;
        if (!parsed || !parsed.restaurant?.slug || !Array.isArray(parsed.bills)) {
          alert("Invalid .pospack.json backup file.");
          return;
        }
        if (
          !window.confirm(
            `Restore backup for "${parsed.restaurant.name}" (${parsed.bills.length} bills, ${parsed.menuItems?.length ?? 0} menu items)? This will replace current data for this restaurant.`,
          )
        ) {
          return;
        }
        // A backup file must never change or add superadmin access
        const restored = normalizeWorkspace({
          ...parsed,
          restaurant: { ...parsed.restaurant, slug: workspace.restaurant.slug },
          users: (parsed.users ?? []).filter((u) => u.role !== "SUPER_ADMIN"),
        });
        onUpdate((prev) => ({ ...restored, superAdminPasswordHash: prev.superAdminPasswordHash }));
        alert("Backup restored successfully!");
      } catch {
        alert("Could not parse the selected .pospack.json file.");
      }
    };
    reader.readAsText(file);
    e.target.value = "";
  }

  return (
    <div className="page-wrap" style={{ display: "grid", gap: 16 }}>
      {/* Restaurant, Tax & Swiggy/Zomato Aggregator Settings */}
      <form onSubmit={handleSaveSettings} style={{ display: "grid", gap: 16 }}>
        <div className="panel" style={{ display: "grid", gap: 12 }}>
          <h3 style={{ margin: 0 }}>1. Restaurant, GST & Receipt Configuration</h3>
          <div className="form-grid">
            <div className="field">
              <label>Restaurant / Cafe Name</label>
              <input className="input" value={name} onChange={(e) => setName(e.target.value)} />
            </div>
            <div className="field">
              <label>City</label>
              <input className="input" value={city} onChange={(e) => setCity(e.target.value)} />
            </div>
            <div className="field">
              <label>Country & Currency</label>
              <select
                className="select"
                value={countryCode}
                onChange={(e) => setCountryCode(e.target.value as "IN" | "AE" | "US")}
              >
                <option value="IN">India (INR ₹)</option>
                <option value="AE">UAE (AED)</option>
                <option value="US">United States (USD $)</option>
              </select>
            </div>
            {/* Only restaurants set up earlier as Composition/Unregistered see this, to move to 5% GST */}
            {countryCode === "IN" && r.indiaGstMode !== "REGULAR" && (
              <div className="field">
                <label>GST Setup</label>
                <select
                  className="select"
                  value={indiaGstMode}
                  onChange={(e) => setIndiaGstMode(e.target.value as IndiaGstMode)}
                >
                  <option value={r.indiaGstMode}>
                    {r.indiaGstMode === "COMPOSITION" ? "Composition Scheme (current)" : "Unregistered (current)"}
                  </option>
                  <option value="REGULAR">5% GST (extra or included in price)</option>
                </select>
              </div>
            )}
            <div className="field">
              <label>GSTIN / Tax ID</label>
              <input className="input" value={gstin} onChange={(e) => setGstin(e.target.value.toUpperCase())} />
            </div>
            <div className="field">
              <label>FSSAI Number</label>
              <input className="input" value={fssai} onChange={(e) => setFssai(e.target.value)} />
            </div>
            <div className="field">
              <label>Merchant UPI ID</label>
              <input className="input" value={upiVpa} onChange={(e) => setUpiVpa(e.target.value)} />
            </div>
            <div className="field">
              <label>Business Day Cutoff Hour (Default 5 = 5 AM to 5 AM)</label>
              <select
                className="select"
                value={cutoffHour}
                onChange={(e) => setCutoffHour(Number(e.target.value))}
              >
                {Array.from({ length: 12 }, (_, h) => (
                  <option key={h} value={h}>
                    {String(h).padStart(2, "0")}:00 AM — Next Day {String(h).padStart(2, "0")}:00 AM
                  </option>
                ))}
              </select>
            </div>
            <div className="field">
              <label>Bill Retention Period (Years)</label>
              <input
                className="input"
                type="number"
                min={1}
                max={20}
                value={retentionYears}
                onChange={(e) => setRetentionYears(Number(e.target.value))}
              />
            </div>
          </div>

          <div className="form-grid">
            <div className="field">
              <label>Receipt Header Lines (one per line)</label>
              <textarea className="textarea" rows={2} value={headerText} onChange={(e) => setHeaderText(e.target.value)} />
            </div>
            <div className="field">
              <label>Receipt Footer Lines (one per line)</label>
              <textarea className="textarea" rows={2} value={footerText} onChange={(e) => setFooterText(e.target.value)} />
            </div>
          </div>
        </div>

        {/* Swiggy & Zomato Integration & Sec 9(5) Configuration */}
        <div className="panel" style={{ display: "grid", gap: 12 }}>
          <h3 style={{ margin: 0 }}>2. Swiggy & Zomato Integration (Online Webhook + Manual Offline)</h3>
          <p style={{ margin: 0, fontSize: 12, color: "var(--muted)" }}>
            Swiggy & Zomato settle payments weekly/monthly directly to your bank and collect GST
            under Section 9(5). Their prices vary per order, so the POS records only the{" "}
            <strong>order ID and items</strong>. Reports show the number of orders, not the amount.
          </p>
          <div className="form-grid">
            {(
              [
                ["SWIGGY", swiggyCfg, setSwiggyCfg],
                ["ZOMATO", zomatoCfg, setZomatoCfg],
              ] as const
            ).map(([label, cfg, setter]) => (
              <div
                key={label}
                style={{
                  border: "1px solid var(--border)",
                  borderRadius: 10,
                  padding: 12,
                  background: "var(--surface-subtle)",
                  display: "grid",
                  gap: 8,
                }}
              >
                <strong>{label} Channel</strong>
                <div style={{ fontSize: 11, color: "var(--muted)" }}>
                  Online Webhook Endpoint: <code>/webhooks/aggregators/{label}</code>
                </div>
                <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12, cursor: "pointer" }}>
                  <input
                    type="checkbox"
                    checked={cfg.enabled}
                    onChange={(e) => setter({ ...cfg, enabled: e.target.checked })}
                  />
                  <span>Enable {label} channel on POS</span>
                </label>
                <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12, cursor: "pointer" }}>
                  <input
                    type="checkbox"
                    checked={cfg.autoAcceptOnlineOrders}
                    onChange={(e) => setter({ ...cfg, autoAcceptOnlineOrders: e.target.checked })}
                  />
                  <span>Auto-accept incoming online {label} orders & send to kitchen</span>
                </label>
                <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12, cursor: "pointer" }}>
                  <input
                    type="checkbox"
                    checked={cfg.ecoCollectsGst}
                    onChange={(e) => setter({ ...cfg, ecoCollectsGst: e.target.checked })}
                  />
                  <span>
                    <strong>ECO Collects GST (Sec 9(5))</strong> — No restaurant GST charged on {label} bills
                  </span>
                </label>
              </div>
            ))}
          </div>

          <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
            <button type="submit" className="btn btn-primary">
              Save Restaurant & Aggregator Settings
            </button>
            {savedNotice && <span style={{ color: "var(--success)", fontSize: 13, fontWeight: 600 }}>Saved!</span>}
          </div>
        </div>
      </form>

      {/* Multiple UPI QR Accounts Configuration */}
      <div className="panel" style={{ display: "grid", gap: 12 }}>
        <h3 style={{ margin: 0 }}>3. UPI QR Accounts ({workspace.upiAccounts.length})</h3>
        <p style={{ margin: 0, fontSize: 12, color: "var(--muted)" }}>
          Add multiple UPI QR accounts (PhonePe, Google Pay, Paytm, BharatPe, Bank QR, etc.). Cashiers
          select which active UPI received the customer&apos;s payment during billing and credit settlement
          so every rupee is tracked per UPI ID &amp; Bank.
        </p>

        {upiError && <div className="alert-error" style={{ marginBottom: 0 }}>{upiError}</div>}

        <form onSubmit={addUpiAccount} className="form-grid" style={{ alignItems: "end" }}>
          <div className="field">
            <label>Alias *</label>
            <input
              className="input"
              placeholder="e.g. Counter 1 PhonePe"
              value={upiAlias}
              onChange={(e) => setUpiAlias(e.target.value)}
            />
          </div>
          <div className="field">
            <label>UPI Provider *</label>
            <select
              className="select"
              value={upiProvider}
              onChange={(e) => setUpiProvider(e.target.value)}
            >
              {UPI_PROVIDERS.map((p) => (
                <option key={p} value={p}>{p}</option>
              ))}
            </select>
          </div>
          <div className="field">
            <label>UPI ID *</label>
            <input
              className="input"
              placeholder="e.g. restaurant@ybl"
              value={upiIdInput}
              onChange={(e) => setUpiIdInput(e.target.value)}
            />
          </div>
          <div className="field">
            <label>Bank Name</label>
            <input
              className="input"
              placeholder="e.g. HDFC Bank"
              value={upiBankName}
              onChange={(e) => setUpiBankName(e.target.value)}
            />
          </div>
          <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12, cursor: "pointer", paddingBottom: 8 }}>
            <input
              type="checkbox"
              checked={upiActive}
              onChange={(e) => setUpiActive(e.target.checked)}
            />
            Active (available on Billing screen)
          </label>
          <button type="submit" className="btn btn-primary">Add UPI Account</button>
        </form>

        {workspace.upiAccounts.length === 0 ? (
          <p style={{ margin: 0, fontSize: 13, color: "var(--muted)" }}>
            No UPI accounts added yet. Add your restaurant&apos;s QR code UPI IDs above.
          </p>
        ) : (
          <table>
            <thead>
              <tr>
                <th>Alias</th>
                <th>Provider</th>
                <th>UPI ID</th>
                <th>Bank Name</th>
                <th>Status</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {workspace.upiAccounts.map((u) => (
                <tr key={u.id}>
                  <td><strong>{u.alias}</strong></td>
                  <td>{u.provider}</td>
                  <td><code>{u.upiId}</code></td>
                  <td>{u.bankName || "—"}</td>
                  <td>
                    <span className={`badge ${u.active ? "badge-veg" : "badge-nonveg"}`}>
                      {u.active ? "Active" : "Not Active"}
                    </span>
                  </td>
                  <td style={{ display: "flex", gap: 6 }}>
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => toggleUpiActive(u.id)}
                    >
                      {u.active ? "Set Inactive" : "Activate"}
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm btn-danger-outline"
                      onClick={() => deleteUpiAccount(u.id)}
                    >
                      Delete
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {/* Thermal Printer & Cash Drawer Configuration */}
      <div className="panel" style={{ display: "grid", gap: 12 }}>
        <h3 style={{ margin: 0 }}>4. Thermal Printer & Cash Drawer Configuration</h3>
        <p style={{ margin: 0, fontSize: 12, color: "var(--muted)" }}>
          KOTs and bills print through the browser, on the default printer of the device that sends them. The LAN
          and USB entries below are saved for reference and are not used for printing yet.
        </p>

        <form onSubmit={addPrinter} className="form-grid" style={{ alignItems: "end" }}>
          <div className="field">
            <label>Printer Name</label>
            <input className="input" placeholder="e.g. Tandoor KOT Printer" value={prtName} onChange={(e) => setPrtName(e.target.value)} />
          </div>
          <div className="field">
            <label>Purpose</label>
            <select className="select" value={prtRole} onChange={(e) => setPrtRole(e.target.value as "BILLING" | "KOT_STATION")}>
              <option value="BILLING">Billing Receipt Printer</option>
              <option value="KOT_STATION">Kitchen Station KOT Printer</option>
            </select>
          </div>
          {prtRole === "KOT_STATION" && (
            <div className="field">
              <label>Kitchen Station</label>
              <input className="input" value={prtStation} onChange={(e) => setPrtStation(e.target.value)} />
            </div>
          )}
          <div className="field">
            <label>Connection Type</label>
            <select
              className="select"
              value={prtConn}
              onChange={(e) => setPrtConn(e.target.value as PrinterConfig["connectionType"])}
            >
              <option value="LAN_TCP_9100">LAN / Ethernet IP (Port 9100)</option>
              <option value="USB_SPOOLER">USB / Windows Spooler</option>
              <option value="BROWSER_PRINT">Browser Print Dialog</option>
            </select>
          </div>
          {prtConn === "LAN_TCP_9100" && (
            <div className="field">
              <label>Printer LAN IP</label>
              <input className="input" value={prtIp} onChange={(e) => setPrtIp(e.target.value)} />
            </div>
          )}
          <div className="field">
            <label>Paper Width</label>
            <select className="select" value={prtWidth} onChange={(e) => setPrtWidth(e.target.value as ThermalPaperWidth)}>
              <option value="80mm">80mm</option>
              <option value="58mm">58mm</option>
            </select>
          </div>
          <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12 }}>
            <input type="checkbox" checked={prtDrawer} onChange={(e) => setPrtDrawer(e.target.checked)} />
            Kick Cash Drawer (RJ11)
          </label>
          <button type="submit" className="btn btn-primary">Add Printer</button>
        </form>

        <table>
          <thead>
            <tr>
              <th>Printer</th>
              <th>Role / Station</th>
              <th>Connection</th>
              <th>Width</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            {workspace.printers.map((p) => (
              <tr key={p.id}>
                <td><strong>{p.name}</strong></td>
                <td>{p.role === "BILLING" ? "Billing Counter" : `KOT (${p.station})`}</td>
                <td>
                  {p.connectionType}
                  {p.ipAddress ? ` (${p.ipAddress}:${p.port ?? 9100})` : ""}
                </td>
                <td>{p.paperWidth}</td>
                <td style={{ display: "flex", gap: 6 }}>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() =>
                      alert(
                        "Slips print on the printer selected in this device's browser. Send a KOT or reprint a bill to test it.",
                      )
                    }
                  >
                    Test Print
                  </button>
                  <button type="button" className="btn btn-sm btn-danger-outline" onClick={() => deletePrinter(p.id)}>
                    Delete
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <TablesSettings workspace={workspace} onUpdate={onUpdate} />

      <div className="panel" style={{ display: "grid", gap: 8 }}>
        <h3 style={{ margin: 0 }}>Kitchen Display (KDS)</h3>
        <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 14, cursor: "pointer" }}>
          <input type="checkbox" checked={r.kdsEnabled} onChange={toggleKds} />
          This restaurant has a kitchen display screen
        </label>
        <p style={{ margin: 0, fontSize: 12, color: "var(--muted)" }}>
          {r.kdsEnabled
            ? "KOTs appear on the Kitchen KDS screen."
            : "The Kitchen KDS button is hidden and every KOT is printed as soon as it is sent."}
        </p>
      </div>

      {/* Preparation Counters / Kitchen Stations */}
      <div className="panel" style={{ display: "grid", gap: 12 }}>
        <h3 style={{ margin: 0 }}>5. Kitchen Stations &amp; Food Counters ({workspace.stations.length})</h3>
        <p style={{ margin: 0, fontSize: 12, color: "var(--muted)" }}>
          Configure separate preparation counters (e.g. <strong>MAIN</strong> for Main Kitchen,{" "}
          <strong>SHAWARMA</strong> for Shawarma Counter, <strong>TANDOOR</strong>, <strong>JUICE</strong>).
          Counters with <strong>Send to KDS</strong> unchecked will generate a separate manual/printed KOT slip
          and will <strong>not</strong> clutter the Main Kitchen KDS display. Sales from each counter are tracked
          separately on the Dashboard.
        </p>

        <form onSubmit={addStation} className="form-grid" style={{ alignItems: "end" }}>
          <div className="field">
            <label>Counter / Station Code *</label>
            <input
              className="input"
              placeholder="e.g. SHAWARMA"
              value={stCode}
              onChange={(e) => setStCode(e.target.value.toUpperCase())}
            />
          </div>
          <div className="field">
            <label>Display Name</label>
            <input
              className="input"
              placeholder="e.g. Shawarma Counter"
              value={stName}
              onChange={(e) => setStName(e.target.value)}
            />
          </div>
          <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12, cursor: "pointer", paddingBottom: 8 }}>
            <input
              type="checkbox"
              checked={stSendToKds}
              onChange={(e) => setStSendToKds(e.target.checked)}
            />
            Send KOT to KDS Display (uncheck for manual/printed counter slip)
          </label>
          <button type="submit" className="btn btn-primary">Add Counter / Station</button>
        </form>

        <table>
          <thead>
            <tr>
              <th>Code</th>
              <th>Counter / Station Name</th>
              <th>KOT Routing</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            {workspace.stations.map((s) => (
              <tr key={s.code}>
                <td><strong>{s.code}</strong></td>
                <td>{s.name}</td>
                <td>
                  <span className={`badge ${s.sendToKds ? "badge-veg" : "badge-role"}`}>
                    {s.sendToKds ? r.kdsEnabled ? "Kitchen Display" : "Printed (display is off)" : "Manual / Print Slip Only (No Kitchen KDS)"}
                  </span>
                </td>
                <td style={{ display: "flex", gap: 6 }}>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => toggleStationKds(s.code)}
                  >
                    {s.sendToKds ? "Switch to Manual Slip" : "Enable KDS"}
                  </button>
                  {s.code !== "MAIN" && (
                    <button
                      type="button"
                      className="btn btn-sm btn-danger-outline"
                      onClick={() => deleteStation(s.code)}
                    >
                      Remove
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Counters & Export */}
      <div className="panel">
        <h3 style={{ margin: "0 0 10px" }}>6. Billing Counters ({workspace.counters.length})</h3>
        <form onSubmit={addCounter} style={{ display: "flex", gap: 8, maxWidth: 420, marginBottom: 12 }}>
          <input
            className="input"
            placeholder="New counter name (e.g. Parcel Counter)"
            value={newCounterName}
            onChange={(e) => setNewCounterName(e.target.value)}
          />
          <button type="submit" className="btn btn-primary">Add Counter</button>
        </form>
        <table>
          <thead>
            <tr>
              <th>Code</th>
              <th>Name</th>
              <th>Bill Series Prefix</th>
              <th>LAN Hub</th>
            </tr>
          </thead>
          <tbody>
            {workspace.counters.map((c) => (
              <tr key={c.code}>
                <td><strong>{c.code}</strong></td>
                <td>{c.name}</td>
                <td>{c.billSeriesPrefix}</td>
                <td>{c.isLanHub ? "Primary LAN Hub" : "Secondary"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="panel">
        <h3 style={{ marginTop: 0 }}>UrbanPiper Integration &amp; Bulk Menu Upload (Swiggy + Zomato)</h3>
        <p style={{ fontSize: 13, color: "var(--muted)", marginTop: 0 }}>
          Connect your UrbanPiper account once to receive live Swiggy &amp; Zomato orders and push your entire menu in
          bulk instead of adding items one by one.
        </p>

        <div
          style={{
            background: "#f8fafc",
            border: "1px solid #e2e8f0",
            borderRadius: 8,
            padding: 10,
            marginBottom: 12,
            fontSize: 13,
          }}
        >
          <strong>Order Relay Webhook URL (paste into UrbanPiper Atlas):</strong>
          <div style={{ fontFamily: "monospace", marginTop: 4, wordBreak: "break-all" }}>
            {(upConfig.cloudApiBaseUrl || "https://aliyamtechnologies.in").replace(/\/+$/, "")}/webhooks/urbanpiper/
            {r.slug}/order
          </div>
        </div>

        <div className="grid-2" style={{ gap: 10, marginBottom: 12 }}>
          <label>
            <input
              type="checkbox"
              checked={upConfig.enabled}
              onChange={(e) => setUpConfig((p) => ({ ...p, enabled: e.target.checked }))}
            />{" "}
            Enable UrbanPiper Live Orders
          </label>
          <label>
            Environment
            <select
              className="input"
              value={upConfig.environment}
              onChange={(e) =>
                setUpConfig((p) => ({
                  ...p,
                  environment: e.target.value as "staging" | "production",
                }))
              }
            >
              <option value="staging">Staging / Sandbox (staging.urbanpiper.com)</option>
              <option value="production">Production (api.urbanpiper.com)</option>
            </select>
          </label>
          <label>
            Cloud API Base URL
            <input
              className="input"
              placeholder="https://aliyamtechnologies.in"
              value={upConfig.cloudApiBaseUrl}
              onChange={(e) => setUpConfig((p) => ({ ...p, cloudApiBaseUrl: e.target.value }))}
            />
          </label>
          <label>
            UrbanPiper Location Ref ID
            <input
              className="input"
              placeholder={r.slug}
              value={upConfig.locationRefId}
              onChange={(e) => setUpConfig((p) => ({ ...p, locationRefId: e.target.value }))}
            />
          </label>
          <label>
            UrbanPiper API Username
            <input
              className="input"
              placeholder="biz_username"
              value={upConfig.username}
              onChange={(e) => setUpConfig((p) => ({ ...p, username: e.target.value }))}
            />
          </label>
          <label>
            UrbanPiper API Key
            <input
              className="input"
              type="password"
              placeholder="Paste API key from UrbanPiper"
              value={upConfig.apiKey}
              onChange={(e) => setUpConfig((p) => ({ ...p, apiKey: e.target.value }))}
            />
          </label>
        </div>

        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => {
              onUpdate((prev) => ({
                ...prev,
                restaurant: { ...prev.restaurant, urbanPiper: upConfig },
              }));
              setUpSyncStatus("UrbanPiper settings saved.");
            }}
          >
            Save UrbanPiper Settings
          </button>

          <button
            type="button"
            className="btn btn-primary"
            disabled={upSyncing}
            onClick={async () => {
              if (!upConfig.cloudApiBaseUrl) {
                setUpSyncStatus("Set Cloud API Base URL first (e.g. https://aliyamtechnologies.in).");
                return;
              }
              setUpSyncing(true);
              setUpSyncStatus(null);
              try {
                const base = upConfig.cloudApiBaseUrl.replace(/\/+$/, "");
                const res = await fetch(`${base}/pos/${encodeURIComponent(r.slug)}/api/urbanpiper/menu-sync`, {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({
                    categories: workspace.categories,
                    menuItems: workspace.menuItems,
                    platforms: ["swiggy", "zomato"],
                    credentials: upConfig.apiKey
                      ? {
                          environment: upConfig.environment,
                          username: upConfig.username,
                          apiKey: upConfig.apiKey,
                          locationRefId: upConfig.locationRefId || r.slug,
                        }
                      : undefined,
                  }),
                });
                const data = (await res.json()) as {
                  ok?: boolean;
                  mode?: string;
                  summary?: { categoriesCount: number; itemsCount: number };
                  error?: string;
                };
                if (!res.ok || !data.ok) {
                  throw new Error(data.error || `HTTP ${res.status}`);
                }
                const nowIso = new Date().toISOString();
                onUpdate((prev) => ({
                  ...prev,
                  restaurant: {
                    ...prev.restaurant,
                    urbanPiper: { ...upConfig, lastMenuSyncAt: nowIso },
                  },
                }));
                setUpSyncStatus(
                  data.mode === "LIVE_PUSH"
                    ? `Bulk pushed ${data.summary?.categoriesCount ?? 0} categories & ${data.summary?.itemsCount ?? 0} items to UrbanPiper!`
                    : `Dry-run validated ${data.summary?.categoriesCount ?? 0} categories & ${data.summary?.itemsCount ?? 0} items (add API Key to push live).`,
                );
              } catch (err) {
                setUpSyncStatus(`Bulk sync failed: ${err instanceof Error ? err.message : String(err)}`);
              } finally {
                setUpSyncing(false);
              }
            }}
          >
            {upSyncing ? "Uploading Menu..." : `Push Entire Menu to UrbanPiper (${workspace.menuItems.length} items)`}
          </button>

          <button
            type="button"
            className="btn"
            onClick={() => {
              const catById = new Map(workspace.categories.map((c) => [c.id, c.name]));
              const header = ["SKU", "Item Name", "Category", "Dietary", "Swiggy Price", "Zomato Price", "Tax Group", "Kitchen Station"];
              const rows = workspace.menuItems.map((m) => [
                m.sku,
                `"${m.name.replace(/"/g, '""')}"`,
                `"${(catById.get(m.categoryId) ?? m.categoryId).replace(/"/g, '""')}"`,
                m.dietaryTag,
                String(m.prices.SWIGGY ?? m.prices.DEFAULT),
                String(m.prices.ZOMATO ?? m.prices.DEFAULT),
                m.isMrp ? "MRP_EXEMPT" : m.taxGroupId,
                m.kitchenStation,
              ]);
              const csv = [header.join(","), ...rows.map((r) => r.join(","))].join("\n");
              const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
              const url = URL.createObjectURL(blob);
              const a = document.createElement("a");
              a.href = url;
              a.download = `${r.slug}-urbanpiper-bulk-menu.csv`;
              a.click();
              URL.revokeObjectURL(url);
            }}
          >
            Download Bulk Menu CSV
          </button>
        </div>

        {upSyncStatus && (
          <div style={{ marginTop: 10, fontSize: 13, fontWeight: 600, color: "#0f766e" }}>{upSyncStatus}</div>
        )}
        {r.urbanPiper?.lastMenuSyncAt && (
          <div style={{ marginTop: 4, fontSize: 12, color: "var(--muted)" }}>
            Last bulk menu sync: {r.urbanPiper.lastMenuSyncAt.slice(0, 19).replace("T", " ")}
          </div>
        )}
      </div>

      <div className="panel" style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 10 }}>
        <div>
          <strong>Backup, Restore &amp; Offline → Online Migration (.pospack.json)</strong>
          <div style={{ fontSize: 12, color: "var(--muted)" }}>
            Export a full backup (menu, tables, UPI accounts, bills, credit ledger, expenses, vendors) to
            keep on a USB drive or import later into the online cloud version.
          </div>
        </div>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <button type="button" className="btn btn-primary" onClick={exportJsonBackup}>
            Export Backup (.pospack.json)
          </button>
          <label className="btn" style={{ cursor: "pointer" }}>
            Import / Restore Backup
            <input
              type="file"
              accept=".json,.pospack.json"
              style={{ display: "none" }}
              onChange={importJsonBackup}
            />
          </label>
        </div>
      </div>
    </div>
  );
}
