import { useState } from "react";
import { Icon } from "./Icons";
import { Dismissal, Gap } from "../lib/api";
import { Dialog } from "./ui";

/** Short wording for a gap inside a strip or list. */
export function gapText(g: Gap): string {
  return g.label;
}

/**
 * "Still to find" strip for one person. Each gap is a button that lets the user
 * record the answer straight away; the small ✕ marks it as "couldn't find this".
 */
export function ResearchStrip({ gaps, dismissed, onFill, onDismiss, onUndismiss }: {
  gaps: Gap[];
  dismissed: Dismissal[];
  onFill: (gap: Gap) => void;
  onDismiss: (gap: Gap, note: string) => Promise<void>;
  onUndismiss: (key: string) => Promise<void>;
}) {
  const [dismissing, setDismissing] = useState<Gap | null>(null);
  const [note, setNote] = useState("");
  const [showDismissed, setShowDismissed] = useState(false);
  if (gaps.length === 0 && dismissed.length === 0) return null;

  const confirm = async () => {
    if (!dismissing) return;
    await onDismiss(dismissing, note);
    setDismissing(null);
    setNote("");
  };

  return (
    <div className="research-strip" aria-label="Still to find">
      {gaps.length > 0 ? <span className="strip-label">Still to find:</span> : <span className="strip-label done">Nothing left to find.</span>}
      {gaps.map((g) => (
        <span key={g.key} className="gap">
          <button className="gap-fill" title={`Record the ${g.label.toLowerCase()}`} onClick={() => onFill(g)}>{gapText(g)}</button>
          <button className="gap-x" title="Couldn't find this" aria-label={`Couldn't find the ${g.label.toLowerCase()}`} onClick={() => { setDismissing(g); setNote(""); }}><Icon name="close" size="0.9em" /></button>
        </span>
      ))}
      {dismissed.length > 0 && (
        <button className="btn link" onClick={() => setShowDismissed((v) => !v)}>
          {showDismissed ? "Hide" : `${dismissed.length} marked as couldn't find`}
        </button>
      )}
      {showDismissed && (
        <ul className="dismissed">
          {dismissed.map((d) => (
            <li key={d.key}>
              <span className="what">{d.label}</span>
              {d.note && <span className="muted"> — {d.note}</span>}
              <button className="btn link" onClick={() => onUndismiss(d.key)}>Look again</button>
            </li>
          ))}
        </ul>
      )}

      <Dialog
        open={dismissing !== null}
        title={dismissing ? `Couldn't find the ${dismissing.label.toLowerCase()}?` : ""}
        onClose={() => setDismissing(null)}
        footer={<><button className="btn" onClick={() => setDismissing(null)}>Cancel</button><button className="btn primary" onClick={confirm}>Mark as couldn't find</button></>}
      >
        <p>This takes it off the “to find out” list. A note here saves someone repeating the search later.</p>
        <div className="form">
          <div className="field full">
            <label htmlFor="dnote">Where did you look? (optional)</label>
            <textarea id="dnote" rows={3} value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Not in the parish register; cemetery office has no record before 1920." autoFocus />
          </div>
        </div>
      </Dialog>
    </div>
  );
}
