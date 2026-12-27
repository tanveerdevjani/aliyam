import React, { useState } from "react";
import { MACHINES, type AnfState, type Item, type Machine } from "./api";
import type { Send } from "./App";

function MachineItems({ machine, label, items, send }: { machine: Machine; label: string; items: Item[]; send: Send }) {
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function add(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    const problem = await send("POST", "/items", { machine, name });
    setBusy(false);
    setError(problem);
    if (!problem) setName("");
  }

  async function remove(item: Item) {
    if (!window.confirm(`Remove "${item.name}" from the ${label} list? Open requests for it stay.`)) return;
    setError(await send("DELETE", `/items/${item.id}`));
  }

  return (
    <section className="panel">
      <h2>{label} <span className="count">{items.length}</span></h2>
      <form className="add-item" onSubmit={add}>
        <input required maxLength={100} aria-label={`New ${label} item`} placeholder="New item name" value={name} onChange={(e) => setName(e.target.value)} />
        <button className="btn primary" disabled={busy}>Add item</button>
      </form>
      {error && <div className="message error" role="alert">{error}</div>}
      {items.length === 0 && <p className="empty">No items yet. Add the first one above.</p>}
      <ul className="item-rows">
        {items.map((i) => (
          <li key={i.id}>
            {i.name}
            <button className="btn small danger" aria-label={`Remove ${i.name}`} onClick={() => remove(i)}>Remove</button>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function ItemsPage({ state, send }: { state: AnfState; send: Send }) {
  return (
    <main className="items">
      {MACHINES.map((m) => (
        <MachineItems key={m.id} machine={m.id} label={m.label} items={state.items.filter((i) => i.machine === m.id)} send={send} />
      ))}
    </main>
  );
}
