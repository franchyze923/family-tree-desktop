import { useEffect, useState } from "react";
import { api, EventInput, FACT_LABELS, FactEvent } from "../lib/api";
import { Dialog } from "./ui";
import { DateHint } from "./PersonForm";

export function FactDialog({ open, ownerType, existing, presetKind, onSave, onDelete, onClose }: {
  open: boolean;
  ownerType: "person" | "family";
  existing: FactEvent | null;
  /** Kind to start with when adding (e.g. "burial" from the research strip). */
  presetKind?: string;
  onSave: (input: EventInput) => Promise<void>;
  onDelete?: () => Promise<void>;
  onClose: () => void;
}) {
  const [kinds, setKinds] = useState<string[]>([]);
  const [input, setInput] = useState<EventInput>({ kind: "birth" });
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    api.eventKinds(ownerType).then(setKinds).catch(() => {});
    setInput(existing
      ? { kind: existing.kind, label: existing.label, date_text: existing.date_text, place: existing.place, description: existing.description, notes: existing.notes }
      : { kind: presetKind ?? (ownerType === "family" ? "marriage" : "residence"), label: "", date_text: "", place: "", description: "", notes: "" });
  }, [open, ownerType, existing, presetKind]);

  const set = <K extends keyof EventInput>(k: K, v: EventInput[K]) => setInput({ ...input, [k]: v });
  const run = async (f: () => Promise<void>) => { setBusy(true); try { await f(); } finally { setBusy(false); } };

  return (
    <Dialog
      open={open}
      title={existing ? "Edit fact" : "Add a fact"}
      onClose={onClose}
      footer={
        <>
          {existing && onDelete && <button className="btn danger left" disabled={busy} onClick={() => run(onDelete)}>Remove this fact</button>}
          <button className="btn" onClick={onClose}>Cancel</button>
          <button className="btn primary" disabled={busy} onClick={() => run(() => onSave(input))}>Save</button>
        </>
      }
    >
      <div className="form">
        <div className="field">
          <label htmlFor="kind">What kind of fact?</label>
          <select id="kind" value={input.kind} onChange={(e) => set("kind", e.target.value)}>
            {kinds.map((k) => <option key={k} value={k}>{FACT_LABELS[k] ?? k}</option>)}
          </select>
        </div>
        {input.kind === "custom" && (
          <div className="field">
            <label htmlFor="label">Name of this fact</label>
            <input id="label" value={input.label ?? ""} onChange={(e) => set("label", e.target.value)} placeholder="e.g. Baptism, Retirement" />
          </div>
        )}
        <div className="field">
          <label htmlFor="fdate">Date</label>
          <input id="fdate" value={input.date_text ?? ""} onChange={(e) => set("date_text", e.target.value)} placeholder="e.g. 12 Mar 1890, about 1890" />
          <DateHint text={input.date_text ?? ""} />
        </div>
        <div className="field">
          <label htmlFor="fplace">Place</label>
          <input id="fplace" value={input.place ?? ""} onChange={(e) => set("place", e.target.value)} />
        </div>
        <div className="field full">
          <label htmlFor="fdesc">Details</label>
          <input id="fdesc" value={input.description ?? ""} onChange={(e) => set("description", e.target.value)} placeholder="e.g. Carpenter, or the name of the church" />
        </div>
        <div className="field full">
          <label htmlFor="fnotes">Notes</label>
          <textarea id="fnotes" rows={3} value={input.notes ?? ""} onChange={(e) => set("notes", e.target.value)} />
        </div>
      </div>
    </Dialog>
  );
}
