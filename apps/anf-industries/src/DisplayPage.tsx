import React, { useEffect, useRef, useState } from "react";
import {
  byFinishedUrgency,
  byUrgency,
  formatWhen,
  isLate,
  MACHINES,
  pieces,
  PRIORITIES,
  STATUS_LABEL,
  type AnfState,
  type Machine,
  type ProductionRequest,
} from "./api";
import type { Send } from "./App";
import { CctChip, Dialog, ProgressBar } from "./shared";

const CHANGED_BADGE_MS = 4 * 3_600_000;

let audio: AudioContext | null = null;

function chime() {
  if (audio?.state !== "running") return;
  [880, 1175, 1568].forEach((frequency, i) => {
    const start = audio!.currentTime + i * 0.18;
    const tone = audio!.createOscillator();
    const volume = audio!.createGain();
    tone.frequency.value = frequency;
    volume.gain.setValueAtTime(0.4, start);
    volume.gain.exponentialRampToValueAtTime(0.001, start + 0.5);
    tone.connect(volume).connect(audio!.destination);
    tone.start(start);
    tone.stop(start + 0.5);
  });
}

/** Rings when a request arrives or is changed. Browsers allow sound only after a click or key press. */
function useAlertSound(requests: ProductionRequest[]) {
  const [ready, setReady] = useState(audio?.state === "running");
  const known = useRef<Map<string, string | null> | null>(null);

  useEffect(() => {
    const unlock = () => {
      audio ??= new AudioContext();
      void audio.resume().then(() => setReady(true));
    };
    window.addEventListener("pointerdown", unlock);
    window.addEventListener("keydown", unlock);
    return () => {
      window.removeEventListener("pointerdown", unlock);
      window.removeEventListener("keydown", unlock);
    };
  }, []);

  useEffect(() => {
    const before = known.current;
    if (before && requests.some((r) => r.status !== "DONE" && (!before.has(r.id) || before.get(r.id) !== r.editedAt))) chime();
    known.current = new Map(requests.map((r) => [r.id, r.editedAt]));
  }, [requests]);

  return ready;
}

/** Keeps the production screen from going to sleep. */
function useScreenAwake() {
  useEffect(() => {
    let lock: WakeLockSentinel | null = null;
    let stopped = false;
    const request = async () => {
      if (document.visibilityState !== "visible" || !("wakeLock" in navigator)) return;
      try {
        lock = await navigator.wakeLock.request("screen");
        if (stopped) void lock.release();
      } catch {
        // Not allowed on this device; its own power settings apply
      }
    };
    void request();
    document.addEventListener("visibilitychange", request);
    return () => {
      stopped = true;
      document.removeEventListener("visibilitychange", request);
      void lock?.release();
    };
  }, []);
}

function ProgressDialog({ request: r, send, onClose }: { request: ProductionRequest; send: Send; onClose: () => void }) {
  const [made, setMade] = useState(String(r.status === "DONE" ? 0 : r.doneQty));
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const add = (n: number) => setMade((v) => String(Math.min(r.qty, (Number(v) || 0) + n)));

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    const problem = await send("POST", `/requests/${r.id}/progress`, { doneQty: Number(made) });
    setBusy(false);
    if (problem) setError(problem);
    else onClose();
  }

  return (
    <Dialog title={`Request #${r.number}: pieces made`} onClose={onClose}>
      <form className="form" onSubmit={submit}>
        <p>{r.itemName} <CctChip cct={r.cct} /></p>
        <label className="field">
          Total made so far, out of {pieces(r.qty)}
          <input className="huge" type="number" inputMode="numeric" required min={0} max={r.qty} step={1} value={made} onChange={(e) => setMade(e.target.value)} />
        </label>
        <div className="quick">
          {[1, 10, 50, 100, 500].map((n) => (
            <button key={n} type="button" className="btn" onClick={() => add(n)}>+{n}</button>
          ))}
          <button type="button" className="btn" onClick={() => setMade("0")}>Clear</button>
        </div>
        {error && <div className="message error" role="alert">{error}</div>}
        <div className="actions">
          <button type="button" className="btn" onClick={onClose}>Close</button>
          <button className="btn primary" disabled={busy}>Save</button>
        </div>
      </form>
    </Dialog>
  );
}

function Card({ request: r, send, onPartial }: { request: ProductionRequest; send: Send; onPartial: () => void }) {
  const [busy, setBusy] = useState(false);
  const late = isLate(r);
  const changed = r.editedAt !== null && Date.now() - Date.parse(r.editedAt) < CHANGED_BADGE_MS;

  async function progress(doneQty: number) {
    setBusy(true);
    const error = await send("POST", `/requests/${r.id}/progress`, { doneQty });
    setBusy(false);
    if (error) window.alert(error);
  }

  return (
    <article className={`card ${r.status === "NEW" ? "fresh" : ""}`}>
      <header className={`prio-${r.priority}`}>
        <strong>{r.priority}</strong>
        <span>{r.eta ? `${late ? "LATE, was due" : "Due"} ${formatWhen(r.eta)}` : "No ETA"}</span>
      </header>
      <div className="card-body">
        <h3>{r.itemName}</h3>
        {r.customerName && <div className="card-customer">Customer: <strong>{r.customerName}</strong></div>}
        <div className="need">
          <CctChip cct={r.cct} />
          <b>{pieces(r.qty)}</b> pcs
          <span className="status">{STATUS_LABEL[r.status]}</span>
        </div>
        {r.doneQty > 0 && (
          <div className="made">
            <ProgressBar request={r} />
            <span>{pieces(r.doneQty)} made, <b>{pieces(r.qty - r.doneQty)} left</b></span>
          </div>
        )}
        {r.note && <p className="note">{r.note}</p>}
        <div className="card-foot">
          <small>#{r.number}{changed && <em>Changed {formatWhen(r.editedAt!)}</em>}</small>
          <div className="card-actions">
            {r.status === "NEW" && <button className="btn" disabled={busy} onClick={() => progress(0)}>Start</button>}
            <button className="btn" disabled={busy} onClick={onPartial}>Partly done</button>
            <button className="btn done" disabled={busy} onClick={() => progress(r.qty)}>Fully done</button>
          </div>
        </div>
      </div>
    </article>
  );
}

function MachinePane({ id, label, requests, send, onPartial }: {
  id: Machine;
  label: string;
  requests: ProductionRequest[];
  send: Send;
  onPartial: (r: ProductionRequest) => void;
}) {
  const mine = requests.filter((r) => r.machine === id);
  const open = mine.filter((r) => r.status !== "DONE").sort(byUrgency);
  const done = mine.filter((r) => r.status === "DONE").sort(byFinishedUrgency);
  return (
    <section className="pane" aria-label={`${label} machine`}>
      <header className="pane-head">
        <h2>{label}</h2>
        <span>{open.length === 1 ? "1 open request" : `${open.length} open requests`}</span>
        <div className="tallies">
          {PRIORITIES.map((p) => {
            const count = open.filter((r) => r.priority === p.id).length;
            return count > 0 && <span key={p.id} className={`tag prio-${p.id}`}>{count} {p.label}</span>;
          })}
        </div>
      </header>
      <div className="pane-scroll" tabIndex={0}>
        {open.length === 0 && <p className="empty">No open requests for this machine.</p>}
        <div className="cards">
          {open.map((r) => <Card key={r.id} request={r} send={send} onPartial={() => onPartial(r)} />)}
        </div>
        {done.length > 0 && (
          <>
            <h3 className="finished">Finished</h3>
            <div className="table-wrap">
              <table className="done-table">
                <thead>
                  <tr>
                    <th>#</th>
                    <th>Urgency</th>
                    <th>Item</th>
                    <th>CCT</th>
                    <th>Qty</th>
                    <th>Customer</th>
                    <th>Note</th>
                    <th>Finished</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {done.map((r) => (
                    <tr key={r.id}>
                      <td>#{r.number}</td>
                      <td><span className={`tag prio-${r.priority}`}>{r.priority}</span></td>
                      <td><strong>{r.itemName}</strong></td>
                      <td><CctChip cct={r.cct} /></td>
                      <td><strong>{pieces(r.qty)}</strong></td>
                      <td>{r.customerName || "—"}</td>
                      <td className="note-cell">{r.note || "—"}</td>
                      <td>{r.completedAt ? formatWhen(r.completedAt) : "—"}</td>
                      <td><button className="btn small" onClick={() => onPartial(r)}>Not finished</button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>
    </section>
  );
}

export function DisplayPage({ state, send }: { state: AnfState; send: Send }) {
  const [partial, setPartial] = useState<ProductionRequest | null>(null);
  const soundReady = useAlertSound(state.requests);
  useScreenAwake();

  return (
    <main className="display">
      {!soundReady && <button className="sound">Tap here to turn on the sound for new requests</button>}
      <div className="split">
        {MACHINES.map((m) => (
          <MachinePane key={m.id} id={m.id} label={m.label} requests={state.requests} send={send} onPartial={setPartial} />
        ))}
      </div>
      {partial && <ProgressDialog key={partial.id} request={partial} send={send} onClose={() => setPartial(null)} />}
    </main>
  );
}
