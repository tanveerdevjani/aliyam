import React, { useState } from "react";
import {
  byFinishedUrgency,
  byUrgency,
  CCTS,
  formatWhen,
  isLate,
  MACHINES,
  pieces,
  STATUS_LABEL,
  type AnfState,
  type Cct,
  type Machine,
  type Priority,
  type ProductionRequest,
} from "./api";
import type { Send } from "./App";
import { CctChip, Dialog, fromLocalInput, PriorityPicker, ProgressBar, toLocalInput } from "./shared";

interface PageProps {
  state: AnfState;
  send: Send;
}

const NO_QUANTITIES: Record<Cct, string> = { CW: "", NW: "", WW: "", "3IN1": "" };

function NewRequest({ state, send }: PageProps) {
  const [machine, setMachine] = useState<Machine>("MCPCB");
  const [itemId, setItemId] = useState("");
  const [quantities, setQuantities] = useState(NO_QUANTITIES);
  const [priority, setPriority] = useState<Priority>("MEDIUM");
  const [eta, setEta] = useState("");
  const [customerName, setCustomerName] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const filled = Object.entries(quantities).filter(([, v]) => v !== "");
    if (filled.length === 0) return setMessage({ ok: false, text: "Enter a quantity for at least one colour." });
    setBusy(true);
    const error = await send("POST", "/requests", {
      itemId,
      priority,
      eta: fromLocalInput(eta),
      customerName,
      note,
      quantities: Object.fromEntries(filled.map(([cct, v]) => [cct, Number(v)])),
    });
    setBusy(false);
    if (error) return setMessage({ ok: false, text: error });
    setMessage({ ok: true, text: filled.length === 1 ? "Request sent to production." : `${filled.length} requests sent to production.` });
    setItemId("");
    setQuantities(NO_QUANTITIES);
    setPriority("MEDIUM");
    setEta("");
    setCustomerName("");
    setNote("");
  }

  return (
    <form className="panel form" onSubmit={submit}>
      <h2>New request</h2>
      <div className="field" role="group" aria-label="Machine">
        Machine
        <div className="segments">
          {MACHINES.map((m) => (
            <button
              key={m.id}
              type="button"
              className="segment"
              aria-pressed={machine === m.id}
              onClick={() => {
                setMachine(m.id);
                setItemId("");
              }}
            >
              {m.label}
            </button>
          ))}
        </div>
      </div>
      <label className="field">
        Item
        <select required value={itemId} onChange={(e) => setItemId(e.target.value)}>
          <option value="">Choose an item</option>
          {state.items.filter((i) => i.machine === machine).map((i) => (
            <option key={i.id} value={i.id}>{i.name}</option>
          ))}
        </select>
      </label>
      <div className="field" role="group" aria-label="Quantity per colour">
        Pieces needed per colour (CCT)
        <div className="quantities">
          {CCTS.map((c) => (
            <label key={c.id}>
              <CctChip cct={c.id} />
              <input
                type="number"
                inputMode="numeric"
                min={1}
                step={1}
                placeholder="0"
                aria-label={`${c.name} pieces`}
                value={quantities[c.id]}
                onChange={(e) => setQuantities((q) => ({ ...q, [c.id]: e.target.value }))}
              />
            </label>
          ))}
        </div>
      </div>
      <PriorityPicker value={priority} onChange={setPriority} />
      <label className="field">
        Customer name (optional)
        <input maxLength={120} placeholder="e.g. Rajesh Lights" value={customerName} onChange={(e) => setCustomerName(e.target.value)} />
      </label>
      <label className="field">
        ETA: needed by
        <input type="datetime-local" value={eta} onChange={(e) => setEta(e.target.value)} />
      </label>
      <label className="field">
        Note for production (optional)
        <textarea rows={2} maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} />
      </label>
      {message && <div className={`message ${message.ok ? "ok" : "error"}`} role="status">{message.text}</div>}
      <button className="btn primary big" disabled={busy}>{busy ? "Sending…" : "Send to production"}</button>
    </form>
  );
}

function EditRequest({ request: r, state, send, onClose }: PageProps & { request: ProductionRequest; onClose: () => void }) {
  const [itemId, setItemId] = useState(r.itemId);
  const [cct, setCct] = useState(r.cct);
  const [qty, setQty] = useState(String(r.qty));
  const [priority, setPriority] = useState(r.priority);
  const [eta, setEta] = useState(toLocalInput(r.eta));
  const [customerName, setCustomerName] = useState(r.customerName ?? "");
  const [note, setNote] = useState(r.note);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const started = r.doneQty > 0;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    const problem = await send("PUT", `/requests/${r.id}`, { itemId, cct, qty: Number(qty), priority, eta: fromLocalInput(eta), customerName, note });
    setBusy(false);
    if (problem) setError(problem);
    else onClose();
  }

  return (
    <Dialog title={`Edit request #${r.number}`} onClose={onClose}>
      <form className="form" onSubmit={submit}>
        <label className="field">
          Item
          <select value={itemId} disabled={started} onChange={(e) => setItemId(e.target.value)}>
            {!state.items.some((i) => i.id === r.itemId) && <option value={r.itemId}>{r.itemName}</option>}
            {MACHINES.map((m) => (
              <optgroup key={m.id} label={m.label}>
                {state.items.filter((i) => i.machine === m.id).map((i) => (
                  <option key={i.id} value={i.id}>{i.name}</option>
                ))}
              </optgroup>
            ))}
          </select>
        </label>
        <div className="two">
          <label className="field">
            Colour (CCT)
            <select value={cct} disabled={started} onChange={(e) => setCct(e.target.value as Cct)}>
              {CCTS.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
            </select>
          </label>
          <label className="field">
            Pieces
            <input type="number" inputMode="numeric" required min={Math.max(1, r.doneQty)} step={1} value={qty} onChange={(e) => setQty(e.target.value)} />
          </label>
        </div>
        {started && <p className="hint">{pieces(r.doneQty)} pieces are already made, so the item and colour are fixed.</p>}
        <PriorityPicker value={priority} onChange={setPriority} />
        <label className="field">
          Customer name (optional)
          <input maxLength={120} placeholder="e.g. Rajesh Lights" value={customerName} onChange={(e) => setCustomerName(e.target.value)} />
        </label>
        <label className="field">
          ETA: needed by
          <input type="datetime-local" value={eta} onChange={(e) => setEta(e.target.value)} />
        </label>
        <label className="field">
          Note for production (optional)
          <textarea rows={2} maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} />
        </label>
        {error && <div className="message error" role="alert">{error}</div>}
        <div className="actions">
          <button type="button" className="btn" onClick={onClose}>Close</button>
          <button className="btn primary" disabled={busy}>Save changes</button>
        </div>
      </form>
    </Dialog>
  );
}

export function RequestsPage({ state, send }: PageProps) {
  const [filter, setFilter] = useState<Machine | "ALL">("ALL");
  const [editing, setEditing] = useState<ProductionRequest | null>(null);

  const shown = state.requests.filter((r) => filter === "ALL" || r.machine === filter);
  const open = shown.filter((r) => r.status !== "DONE").sort(byUrgency);
  const done = shown.filter((r) => r.status === "DONE").sort(byFinishedUrgency);

  async function cancel(r: ProductionRequest) {
    const made = r.doneQty > 0 ? ` ${pieces(r.doneQty)} pieces are already made.` : "";
    if (!window.confirm(`Cancel request #${r.number} (${r.itemName})?${made} It disappears from the production display.`)) return;
    const error = await send("DELETE", `/requests/${r.id}`);
    if (error) window.alert(error);
  }

  return (
    <main className="requests">
      <NewRequest state={state} send={send} />
      <section className="panel">
        <div className="panel-head">
          <h2>Open requests <span className="count">{open.length}</span></h2>
          <div className="segments compact" role="group" aria-label="Filter by machine">
            <button className="segment" aria-pressed={filter === "ALL"} onClick={() => setFilter("ALL")}>All</button>
            {MACHINES.map((m) => (
              <button key={m.id} className="segment" aria-pressed={filter === m.id} onClick={() => setFilter(m.id)}>{m.label}</button>
            ))}
          </div>
        </div>
        {open.length === 0 && <p className="empty">Nothing is waiting. Requests you send appear here and on the production display.</p>}
        <ul className="rows">
          {open.map((r) => (
            <li key={r.id}>
              <span className={`tag prio-${r.priority}`}>{r.priority}</span>
              <div className="row-main">
                <strong>{r.itemName}</strong>
                <div className="meta">
                  <span>#{r.number}</span>
                  <span>{MACHINES.find((m) => m.id === r.machine)?.label}</span>
                  {r.customerName && <span className="customer">Customer: {r.customerName}</span>}
                  <span className={isLate(r) ? "late" : ""}>{r.eta ? `${isLate(r) ? "Late, was due" : "Due"} ${formatWhen(r.eta)}` : "No ETA"}</span>
                  <span>by {r.createdBy}</span>
                </div>
                {r.note && <div className="note">{r.note}</div>}
              </div>
              <div className="row-qty">
                <div><CctChip cct={r.cct} /> <b>{pieces(r.doneQty)} / {pieces(r.qty)}</b></div>
                <ProgressBar request={r} />
                <small>{STATUS_LABEL[r.status]}</small>
              </div>
              <div className="row-actions">
                <button className="btn small" onClick={() => setEditing(r)}>Edit</button>
                <button className="btn small danger" onClick={() => cancel(r)}>Cancel</button>
              </div>
            </li>
          ))}
        </ul>
        {done.length > 0 && (
          <>
            <h3>Finished <small>removed 2 days after completion</small></h3>
            <div className="table-wrap">
              <table className="done-table">
                <thead>
                  <tr>
                    <th>#</th>
                    <th>Urgency</th>
                    <th>Machine</th>
                    <th>Item</th>
                    <th>CCT</th>
                    <th>Qty</th>
                    <th>Customer</th>
                    <th>Note</th>
                    <th>ETA</th>
                    <th>Finished</th>
                    <th>By</th>
                  </tr>
                </thead>
                <tbody>
                  {done.map((r) => (
                    <tr key={r.id}>
                      <td>#{r.number}</td>
                      <td><span className={`tag prio-${r.priority}`}>{r.priority}</span></td>
                      <td>{MACHINES.find((m) => m.id === r.machine)?.label}</td>
                      <td><strong>{r.itemName}</strong></td>
                      <td><CctChip cct={r.cct} /></td>
                      <td><strong>{pieces(r.qty)}</strong></td>
                      <td>{r.customerName || "—"}</td>
                      <td className="note-cell">{r.note || "—"}</td>
                      <td>{r.eta ? formatWhen(r.eta) : "—"}</td>
                      <td>{r.completedAt ? formatWhen(r.completedAt) : "—"}</td>
                      <td>{r.createdBy}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </section>
      {editing && <EditRequest key={editing.id} request={editing} state={state} send={send} onClose={() => setEditing(null)} />}
    </main>
  );
}
