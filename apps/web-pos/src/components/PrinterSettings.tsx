import React, { useEffect, useState } from "react";
import type { PrintSize, ThermalPaperWidth } from "@yam/domain-core";
import {
  checkHelper,
  HELPER_DOWNLOAD_URL,
  isDirectPrinter,
  listWindowsPrinters,
  pageFor,
  usePrintStatus,
  type PrintSlip,
  type WindowsPrinter,
} from "../printing";
import type { PrinterConfig, PrintSettings, RestaurantWorkspace } from "../types";

interface PrinterSettingsProps {
  workspace: RestaurantWorkspace;
  onUpdate: (updater: (prev: RestaurantWorkspace) => RestaurantWorkspace) => void;
  onPrint: (slip: PrintSlip) => void;
}

const IS_DESKTOP = import.meta.env.MODE === "desktop";

const SIZES: Array<{ value: PrintSize; label: string }> = [
  { value: "SMALL", label: "Small" },
  { value: "NORMAL", label: "Normal" },
  { value: "LARGE", label: "Large" },
  { value: "XLARGE", label: "Extra large" },
];

function connectionLabel(p: PrinterConfig): string {
  if (p.connectionType === "LAN_TCP_9100") return `Network printer ${p.ipAddress}:${p.port ?? 9100}`;
  if (p.connectionType === "BROWSER_PRINT") return "Browser print window";
  return p.windowsPrinterName ? `USB / Windows printer "${p.windowsPrinterName}"` : "Not set up: delete it and add it again";
}

export function PrinterSettings({ workspace, onUpdate, onPrint }: PrinterSettingsProps) {
  const settings = workspace.restaurant.printSettings;
  const { helper } = usePrintStatus();
  const [checking, setChecking] = useState(false);
  const [windowsPrinters, setWindowsPrinters] = useState<WindowsPrinter[]>([]);

  const [role, setRole] = useState<PrinterConfig["role"]>("BILLING");
  const [station, setStation] = useState("ALL");
  const [connection, setConnection] = useState<PrinterConfig["connectionType"]>("USB_SPOOLER");
  const [windowsName, setWindowsName] = useState("");
  const [ip, setIp] = useState("");
  const [paper, setPaper] = useState<ThermalPaperWidth>("80mm");
  const [drawer, setDrawer] = useState(false);
  const [cut, setCut] = useState(false);

  const realPrinters = windowsPrinters.filter((p) => !p.isVirtual);
  const chosenWindows = windowsName || realPrinters[0]?.name || "";

  async function refresh() {
    setChecking(true);
    if (await checkHelper()) {
      try {
        setWindowsPrinters(await listWindowsPrinters());
      } catch {
        setWindowsPrinters([]);
      }
    }
    setChecking(false);
  }

  useEffect(() => {
    void refresh();
  }, []);

  function saveSetting(patch: Partial<PrintSettings>) {
    onUpdate((prev) => ({
      ...prev,
      restaurant: { ...prev.restaurant, printSettings: { ...prev.restaurant.printSettings, ...patch } },
    }));
  }

  function addPrinter(e: React.FormEvent) {
    e.preventDefault();
    if (connection === "USB_SPOOLER" && !chosenWindows) {
      alert("Choose the printer from the list first. If the list is empty, start the print helper on this PC.");
      return;
    }
    if (connection === "LAN_TCP_9100" && !/^[\w.-]+$/.test(ip.trim())) {
      alert("Enter the IP address of the network printer, e.g. 192.168.1.50.");
      return;
    }
    const lan = connection === "LAN_TCP_9100";
    const printer: PrinterConfig = {
      id: `prt-${Date.now()}`,
      name: role === "BILLING" ? "Bill printer" : station === "ALL" ? "Kitchen printer" : `${station} printer`,
      role,
      station: role === "KOT_STATION" ? station : undefined,
      connectionType: connection,
      windowsPrinterName: connection === "USB_SPOOLER" ? chosenWindows : undefined,
      ipAddress: lan ? ip.trim() : undefined,
      port: lan ? 9100 : undefined,
      paperWidth: paper,
      // Windows printer drivers normally cut by themselves; network printers need the command
      autoCut: lan || cut,
      openCashDrawer: role === "BILLING" && drawer,
    };
    onUpdate((prev) => ({
      ...prev,
      // The new printer takes over from an earlier one with the same job
      printers: [...prev.printers.filter((p) => p.role !== printer.role || p.station !== printer.station), printer],
    }));
  }

  function testPrint(p: PrinterConfig) {
    const kind = p.role === "BILLING" ? "BILL" : "KOT";
    onPrint({
      title: `Test print, ${p.name}`,
      pages: [
        pageFor(
          workspace,
          kind,
          (cols) =>
            [
              "-".repeat(cols),
              workspace.restaurant.name.slice(0, cols),
              kind === "BILL" ? "TEST BILL PRINT" : "TEST KOT PRINT",
              "Printer is working.",
              `₹ 1,234.00 (${cols} letters per line)`.slice(0, cols),
              "-".repeat(cols),
            ].join("\n"),
          p,
        ),
      ],
    });
  }

  return (
    <div className="panel" style={{ display: "grid", gap: 14 }}>
      <h3 style={{ margin: 0 }}>4. Printers &amp; Print Settings</h3>

      <div className={helper === "RUNNING" ? "notice-ok" : "notice-warn"}>
        {helper === "RUNNING" ? (
          <strong>Print helper is running on this PC. Bills and KOTs go straight to the printer.</strong>
        ) : checking || helper === "UNKNOWN" ? (
          <span>
            Looking for the print helper on this PC... If the browser asks to access devices or apps on this device,
            choose <strong>Allow</strong>.
          </span>
        ) : IS_DESKTOP ? (
          <strong>The print helper did not start. Close ALIYAM POS and open it again.</strong>
        ) : (
          <>
            <strong>Direct printing is not set up on this device.</strong>
            <ol style={{ margin: "6px 0", paddingLeft: 20 }}>
              <li>
                On the PC connected to the printer,{" "}
                <a href={HELPER_DOWNLOAD_URL} download>
                  download the print helper
                </a>{" "}
                and open it once. It then starts with Windows.
              </li>
              <li>
                Come back here and press Check again. If the browser asks for permission, choose Allow. If you blocked it
                earlier, click the icon left of the web address and allow it there.
              </li>
              <li>Add your printer below.</li>
            </ol>
          </>
        )}{" "}
        {helper !== "UNKNOWN" && (
          <button type="button" className="btn btn-sm" disabled={checking} onClick={refresh}>
            {checking ? "Checking..." : "Check again"}
          </button>
        )}
      </div>

      <form onSubmit={addPrinter} className="form-grid" style={{ alignItems: "end" }}>
        <div className="field">
          <label>Printer is used for</label>
          <select className="select" value={role} onChange={(e) => setRole(e.target.value as PrinterConfig["role"])}>
            <option value="BILLING">Bills (and KOTs without their own printer)</option>
            <option value="KOT_STATION">KOTs only</option>
          </select>
        </div>
        {role === "KOT_STATION" && (
          <div className="field">
            <label>Kitchen station</label>
            <select className="select" value={station} onChange={(e) => setStation(e.target.value)}>
              <option value="ALL">All stations</option>
              {workspace.stations.map((s) => (
                <option key={s.code} value={s.code}>
                  {s.name}
                </option>
              ))}
            </select>
          </div>
        )}
        <div className="field">
          <label>Connection</label>
          <select
            className="select"
            value={connection}
            onChange={(e) => setConnection(e.target.value as PrinterConfig["connectionType"])}
          >
            <option value="USB_SPOOLER">USB / Windows printer</option>
            <option value="LAN_TCP_9100">Network (LAN) printer</option>
            <option value="BROWSER_PRINT">Browser print window</option>
          </select>
        </div>
        {connection === "USB_SPOOLER" && (
          <div className="field">
            <label>Printer in Windows</label>
            <select className="select" value={chosenWindows} onChange={(e) => setWindowsName(e.target.value)}>
              {realPrinters.length === 0 && <option value="">No printers found</option>}
              {realPrinters.map((p) => (
                <option key={p.name} value={p.name}>
                  {p.name}
                  {p.problem ? ` (${p.problem})` : ""}
                </option>
              ))}
            </select>
          </div>
        )}
        {connection === "LAN_TCP_9100" && (
          <div className="field">
            <label>Printer IP address</label>
            <input className="input" placeholder="192.168.1.50" value={ip} onChange={(e) => setIp(e.target.value)} />
          </div>
        )}
        <div className="field">
          <label>Printer paper</label>
          <select className="select" value={paper} onChange={(e) => setPaper(e.target.value as ThermalPaperWidth)}>
            <option value="80mm">80mm</option>
            <option value="58mm">58mm</option>
          </select>
        </div>
        {role === "BILLING" && connection !== "BROWSER_PRINT" && (
          <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12 }}>
            <input type="checkbox" checked={drawer} onChange={(e) => setDrawer(e.target.checked)} />
            Open cash drawer with every bill
          </label>
        )}
        {connection === "USB_SPOOLER" && (
          <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12 }}>
            <input type="checkbox" checked={cut} onChange={(e) => setCut(e.target.checked)} />
            Send cut command (only if slips are not cut)
          </label>
        )}
        <button type="submit" className="btn btn-primary">
          Add Printer
        </button>
      </form>

      <table>
        <thead>
          <tr>
            <th>Used for</th>
            <th>Connection</th>
            <th>Paper</th>
            <th>Actions</th>
          </tr>
        </thead>
        <tbody>
          {workspace.printers.map((p) => (
            <tr key={p.id}>
              <td>
                <strong>{p.role === "BILLING" ? "Bills" : `KOT (${p.station === "ALL" ? "all stations" : p.station})`}</strong>
              </td>
              <td>{connectionLabel(p)}</td>
              <td>{p.paperWidth}</td>
              <td style={{ display: "flex", gap: 6 }}>
                {(isDirectPrinter(p) || p.connectionType === "BROWSER_PRINT") && (
                  <button type="button" className="btn btn-sm" onClick={() => testPrint(p)}>
                    Test Print
                  </button>
                )}
                <button
                  type="button"
                  className="btn btn-sm btn-danger-outline"
                  onClick={() => onUpdate((prev) => ({ ...prev, printers: prev.printers.filter((x) => x.id !== p.id) }))}
                >
                  Delete
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      <div className="form-grid" style={{ borderTop: "1px solid var(--border)", paddingTop: 12 }}>
        <div className="field">
          <label>Bill print size</label>
          <select className="select" value={settings.billSize} onChange={(e) => saveSetting({ billSize: e.target.value as PrintSize })}>
            {SIZES.map((s) => (
              <option key={s.value} value={s.value}>
                {s.label}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label>KOT print size</label>
          <select className="select" value={settings.kotSize} onChange={(e) => saveSetting({ kotSize: e.target.value as PrintSize })}>
            {SIZES.map((s) => (
              <option key={s.value} value={s.value}>
                {s.label}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label>Paper for browser printing</label>
          <select
            className="select"
            value={settings.paperWidth}
            onChange={(e) => saveSetting({ paperWidth: e.target.value as ThermalPaperWidth })}
          >
            <option value="80mm">80mm</option>
            <option value="58mm">58mm</option>
          </select>
        </div>
      </div>

      <div style={{ borderTop: "1px solid var(--border)", paddingTop: 12, display: "grid", gap: 8 }}>
        <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 14, cursor: "pointer" }}>
          <input
            type="checkbox"
            checked={settings.hideTimeEnabled}
            onChange={(e) => saveSetting({ hideTimeEnabled: e.target.checked })}
          />
          Do not print the time on receipts between certain hours
        </label>
        {settings.hideTimeEnabled && (
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <div className="field">
              <label>No time from</label>
              <input
                className="input"
                type="time"
                value={settings.hideTimeFrom}
                onChange={(e) => e.target.value && saveSetting({ hideTimeFrom: e.target.value })}
              />
            </div>
            <div className="field">
              <label>No time until</label>
              <input
                className="input"
                type="time"
                value={settings.hideTimeTo}
                onChange={(e) => e.target.value && saveSetting({ hideTimeTo: e.target.value })}
              />
            </div>
          </div>
        )}
        <p style={{ margin: 0, fontSize: 12, color: "var(--muted)" }}>
          The date is still printed. KOTs, reports and saved bills always keep the real time.
        </p>
      </div>
    </div>
  );
}
