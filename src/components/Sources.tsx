import { useEffect, useState } from "react";
import { Citation, CitationInput, Source, SourceInput, sources } from "../lib/api";
import { Dialog } from "./ui";
import { Icon } from "./Icons";

/** GEDCOM "quality" in plain words. */
export const QUALITY: { value: number | null; label: string; short: string }[] = [
  { value: null, label: "Not sure", short: "" },
  { value: 3, label: "An original record: certificate, census page, headstone, letter", short: "original record" },
  { value: 2, label: "A copy or transcript of a record, or an index", short: "copy or transcript" },
  { value: 1, label: "Someone's memory or a family story", short: "family story" },
  { value: 0, label: "Doubtful", short: "doubtful" },
];
export const qualityShort = (q: number | null) => QUALITY.find((x) => x.value === q)?.short ?? "";

export const emptySource = (): SourceInput => ({ title: "", author: "", publication: "", repository: "", notes: "" });

/** The fields that describe a source. Shared by the citation dialog and the Sources screen. */
export function SourceFields({ value, onChange, autoFocus }: { value: SourceInput; onChange: (v: SourceInput) => void; autoFocus?: boolean }) {
  const set = <K extends keyof SourceInput>(k: K, v: string) => onChange({ ...value, [k]: v });
  return (
    <div className="form">
      <div className="field full">
        <label htmlFor="s-title">What is it?</label>
        <input id="s-title" autoFocus={autoFocus} value={value.title} onChange={(e) => set("title", e.target.value)} placeholder="e.g. 1900 US Census, Death certificate of Ann Lee, Grandma's letters" />
      </div>
      <div className="field">
        <label htmlFor="s-author">Who made it</label>
        <input id="s-author" value={value.author} onChange={(e) => set("author", e.target.value)} placeholder="e.g. US Census Bureau, St Mary's parish" />
      </div>
      <div className="field">
        <label htmlFor="s-publ">Where it was published or found</label>
        <input id="s-publ" value={value.publication} onChange={(e) => set("publication", e.target.value)} placeholder="e.g. Ancestry.com, FamilySearch, a book title" />
      </div>
      <div className="field full">
        <label htmlFor="s-repo">Where the original is kept</label>
        <input id="s-repo" value={value.repository} onChange={(e) => set("repository", e.target.value)} placeholder="e.g. National Archives, the box in the attic" />
      </div>
      <div className="field full">
        <label htmlFor="s-notes">Notes</label>
        <textarea id="s-notes" rows={2} value={value.notes} onChange={(e) => set("notes", e.target.value)} />
      </div>
    </div>
  );
}

const NEW = "__new__";

/**
 * Add or edit one citation: which source, where in it, what it said, how reliable.
 * Offers to create the source on the spot when it is not in the list yet.
 */
export function CitationDialog({ open, ownerType, ownerId, existing, what, onSaved, onClose, onError }: {
  open: boolean;
  ownerType: "person" | "family" | "event";
  ownerId: number;
  existing: Citation | null;
  /** What the citation supports, for the title: "Birth", "Marriage", "this person". */
  what: string;
  onSaved: () => void;
  onClose: () => void;
  onError: (e: unknown) => void;
}) {
  const [list, setList] = useState<Source[]>([]);
  const [choice, setChoice] = useState<string>(NEW);
  const [draft, setDraft] = useState<SourceInput>(emptySource());
  const [input, setInput] = useState<CitationInput>({ source_id: 0 });
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    sources.list("").then((l) => {
      setList(l);
      if (existing) {
        setChoice(String(existing.source_id));
        setInput({ source_id: existing.source_id, page: existing.page, quality: existing.quality, quote: existing.quote, date_text: existing.date_text, notes: existing.notes });
      } else {
        setChoice(l.length ? String(l[0].id) : NEW);
        setInput({ source_id: l[0]?.id ?? 0, page: "", quality: null, quote: "", date_text: "", notes: "" });
      }
      setDraft(emptySource());
    }).catch(onError);
  }, [open, existing, onError]);

  const set = <K extends keyof CitationInput>(k: K, v: CitationInput[K]) => setInput({ ...input, [k]: v });

  const save = async () => {
    setBusy(true);
    try {
      let sourceId = Number(choice);
      if (choice === NEW) {
        const s = await sources.create(draft);
        sourceId = s.id;
      }
      const body = { ...input, source_id: sourceId };
      if (existing) await sources.updateCitation(existing.id, body);
      else await sources.addCitation(ownerType, ownerId, body);
      onSaved();
      onClose();
    } catch (e) { onError(e); } finally { setBusy(false); }
  };
  const remove = async () => {
    if (!existing) return;
    setBusy(true);
    try { await sources.removeCitation(existing.id); onSaved(); onClose(); } catch (e) { onError(e); } finally { setBusy(false); }
  };

  return (
    <Dialog
      open={open}
      title={(existing ? "Source for " : "Add a source for ") + (what === "this person" || what === "the marriage" ? what : `“${what}”`)}
      onClose={onClose}
      wide
      footer={
        <>
          {existing && <button className="btn danger left" disabled={busy} onClick={remove}>Remove this source</button>}
          <button className="btn" onClick={onClose}>Cancel</button>
          <button className="btn primary" disabled={busy} onClick={save}>Save</button>
        </>
      }
    >
      <div className="form">
        <div className="field full">
          <label htmlFor="c-source">Which source?</label>
          <select id="c-source" value={choice} onChange={(e) => setChoice(e.target.value)}>
            {list.map((s) => <option key={s.id} value={s.id}>{s.title}{s.author ? ` — ${s.author}` : ""}</option>)}
            <option value={NEW}>＋ A source that is not in the list yet…</option>
          </select>
        </div>
      </div>
      {choice === NEW && (
        <div className="new-source">
          <SourceFields value={draft} onChange={setDraft} autoFocus />
        </div>
      )}
      <div className="form" style={{ marginTop: "1rem" }}>
        <div className="field">
          <label htmlFor="c-page">Where in the source</label>
          <input id="c-page" value={input.page ?? ""} onChange={(e) => set("page", e.target.value)} placeholder="e.g. page 12, sheet 4 line 20, image 31, a web address" />
        </div>
        <div className="field">
          <label htmlFor="c-date">Date of the record</label>
          <input id="c-date" value={input.date_text ?? ""} onChange={(e) => set("date_text", e.target.value)} placeholder="e.g. 1 Jun 1900" />
        </div>
        <div className="field full">
          <label htmlFor="c-quote">What it says</label>
          <textarea id="c-quote" rows={3} value={input.quote ?? ""} onChange={(e) => set("quote", e.target.value)} placeholder="Copy out the words exactly as they appear, spelling mistakes and all." />
        </div>
        <div className="field">
          <label htmlFor="c-quality">How reliable is it?</label>
          <select id="c-quality" value={input.quality == null ? "" : String(input.quality)} onChange={(e) => set("quality", e.target.value === "" ? null : Number(e.target.value))}>
            {QUALITY.map((q) => <option key={String(q.value)} value={q.value == null ? "" : q.value}>{q.label}</option>)}
          </select>
        </div>
        <div className="field">
          <label htmlFor="c-notes">Notes</label>
          <input id="c-notes" value={input.notes ?? ""} onChange={(e) => set("notes", e.target.value)} />
        </div>
      </div>
    </Dialog>
  );
}

/** The citations under one fact (or person), each editable, plus "Add a source". */
export function CitationList({ citations, ownerType, ownerId, what, onChanged, onError, heading }: {
  citations: Citation[];
  ownerType: "person" | "family" | "event";
  ownerId: number;
  what: string;
  onChanged: () => void;
  onError: (e: unknown) => void;
  /** Shown before the list when there is one, e.g. "Sources about this person". */
  heading?: string;
}) {
  const [editing, setEditing] = useState<{ existing: Citation | null } | null>(null);
  return (
    <div className="cite-list">
      {heading && (citations.length > 0 || true) && <span className="cite-heading">{heading}</span>}
      {citations.map((c) => (
        <div key={c.id} className="cite-line">
          <Icon name="book" size="1em" />
          <span className="src">{c.source_title}</span>
          {c.page && <span>· {c.page}</span>}
          {c.quality != null && <span>· {qualityShort(c.quality)}</span>}
          {c.quote && <span className="quote">“{c.quote.length > 90 ? c.quote.slice(0, 89).trimEnd() + "…" : c.quote}”</span>}
          <button className="btn link cite-edit" onClick={() => setEditing({ existing: c })}>Edit</button>
        </div>
      ))}
      <button className="btn link cite-add" onClick={() => setEditing({ existing: null })}>
        {citations.length ? "Add another source" : "Add a source"}
      </button>
      <CitationDialog
        open={editing != null}
        ownerType={ownerType}
        ownerId={ownerId}
        existing={editing?.existing ?? null}
        what={what}
        onSaved={onChanged}
        onClose={() => setEditing(null)}
        onError={onError}
      />
    </div>
  );
}
