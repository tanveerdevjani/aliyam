import { useEffect, useRef, type ReactNode } from "react";
import { CCTS, PRIORITIES, type Cct, type Priority, type ProductionRequest } from "./api";

export function CctChip({ cct }: { cct: Cct }) {
  return <span className={`cct cct-${cct}`}>{CCTS.find((c) => c.id === cct)?.label}</span>;
}

export function PriorityPicker({ value, onChange }: { value: Priority; onChange: (p: Priority) => void }) {
  return (
    <div className="field" role="group" aria-label="Urgency">
      Urgency
      <div className="segments">
        {PRIORITIES.map((p) => (
          <button key={p.id} type="button" className={`segment prio-${p.id}`} aria-pressed={value === p.id} onClick={() => onChange(p.id)}>
            {p.label}
          </button>
        ))}
      </div>
    </div>
  );
}

export function ProgressBar({ request: r }: { request: ProductionRequest }) {
  return (
    <div className="bar" role="progressbar" aria-label="Pieces made" aria-valuemin={0} aria-valuemax={r.qty} aria-valuenow={r.doneQty}>
      <span style={{ width: `${(r.doneQty / r.qty) * 100}%` }} />
    </div>
  );
}

export function Dialog({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);
  return (
    <dialog ref={ref} aria-label={title} onCancel={(e) => { e.preventDefault(); onClose(); }}>
      <h2>{title}</h2>
      {children}
    </dialog>
  );
}

/** ISO time to the value a datetime-local input needs, in this device's time zone. */
export function toLocalInput(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

export const fromLocalInput = (value: string): string | null => (value ? new Date(value).toISOString() : null);
