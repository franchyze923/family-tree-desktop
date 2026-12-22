import { useEffect, useState } from "react";
import { api, emptyNewPerson, fullName, lifeSpan, NewPerson, PersonRef, PersonSummary, Sex } from "../lib/api";
import { Dialog, Avatar } from "./ui";
import { PersonForm } from "./PersonForm";

/**
 * "Add a relative" dialog: either type a new person or pick someone already in the tree.
 * Defaults to the new-person form because that is the common case while building a tree.
 */
export function PersonPicker({ open, title, excludeIds, defaults, onPick, onClose }: {
  open: boolean;
  title: string;
  excludeIds: number[];
  defaults?: Partial<NewPerson>;
  onPick: (ref: PersonRef) => Promise<void>;
  onClose: () => void;
}) {
  const [mode, setMode] = useState<"new" | "existing">("new");
  const [person, setPerson] = useState<NewPerson>(emptyNewPerson());
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<PersonSummary[]>([]);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (open) {
      setMode("new");
      setPerson({ ...emptyNewPerson(), ...defaults });
      setQuery("");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const excludeKey = excludeIds.join(",");
  useEffect(() => {
    if (!open || mode !== "existing") return;
    const exclude = excludeKey ? excludeKey.split(",").map(Number) : [];
    api.listPeople(query).then((r) => setResults(r.filter((p) => !exclude.includes(p.id)))).catch(() => {});
  }, [open, mode, query, excludeKey]);

  const submit = async (ref: PersonRef) => {
    setBusy(true);
    try { await onPick(ref); } finally { setBusy(false); }
  };

  return (
    <Dialog
      open={open}
      title={title}
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose}>Cancel</button>
          {mode === "new" && (
            <button className="btn primary" disabled={busy} onClick={() => submit({ kind: "new", person })}>Add</button>
          )}
        </>
      }
    >
      <div className="picker-tabs">
        <button className="btn" aria-pressed={mode === "new"} onClick={() => setMode("new")}>Someone new</button>
        <button className="btn" aria-pressed={mode === "existing"} onClick={() => setMode("existing")}>Someone already in the tree</button>
      </div>
      {mode === "new" ? (
        <PersonForm value={person} onChange={setPerson} autoFocus />
      ) : (
        <>
          <div className="search">
            <input autoFocus placeholder="Type a name…" value={query} onChange={(e) => setQuery(e.target.value)} />
          </div>
          {results.length === 0 ? (
            <div className="empty">No one found.</div>
          ) : (
            <ul className="people">
              {results.map((p) => (
                <li key={p.id}>
                  <button disabled={busy} onClick={() => submit({ kind: "existing", id: p.id })}>
                    <Avatar sex={p.sex} name={fullName(p)} mediaId={p.profile_media_id} />
                    <span className="name">{fullName(p)}</span>
                    <span className="years">{lifeSpan(p)}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </Dialog>
  );
}

export function sexDefaultFor(role: "father" | "mother" | "spouse-of", other?: Sex): Partial<NewPerson> {
  if (role === "father") return { sex: "male" };
  if (role === "mother") return { sex: "female" };
  if (other === "male") return { sex: "female" };
  if (other === "female") return { sex: "male" };
  return {};
}
