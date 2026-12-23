import { useCallback, useEffect, useState } from "react";
import { Source, SourceDetail, SourceInput, sources } from "../lib/api";
import { Dialog } from "../components/ui";
import { Icon } from "../components/Icons";
import { SourceFields, emptySource } from "../components/Sources";

/** Every source in the tree: what it is, how often it is cited, and where. */
export function SourcesList({ onOpenPerson, onError, notify }: {
  onOpenPerson: (id: number) => void;
  onError: (e: unknown) => void;
  notify: (text: string) => void;
}) {
  const [query, setQuery] = useState("");
  const [list, setList] = useState<Source[]>([]);
  const [open, setOpen] = useState<SourceDetail | null>(null);
  const [draft, setDraft] = useState<SourceInput>(emptySource());
  const [adding, setAdding] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => sources.list(query).then(setList).catch(onError), [query, onError]);
  useEffect(() => { load(); }, [load]);

  const show = async (id: number) => {
    try {
      const d = await sources.get(id);
      setOpen(d);
      setDraft({ title: d.source.title, author: d.source.author, publication: d.source.publication, repository: d.source.repository, notes: d.source.notes });
      setConfirm(false);
    } catch (e) { onError(e); }
  };
  const save = async () => {
    setBusy(true);
    try {
      if (open) { await sources.update(open.source.id, draft); setOpen(null); }
      else { await sources.create(draft); setAdding(false); }
      await load();
      notify("Source saved.");
    } catch (e) { onError(e); } finally { setBusy(false); }
  };
  const remove = async () => {
    if (!open) return;
    setBusy(true);
    try {
      const n = await sources.remove(open.source.id);
      setOpen(null);
      await load();
      notify(n ? `Source removed, along with ${n} ${n === 1 ? "place" : "places"} it was cited.` : "Source removed.");
    } catch (e) { onError(e); } finally { setBusy(false); }
  };

  const total = list.reduce((n, s) => n + s.citation_count, 0);
  return (
    <div className="content narrow sources">
      <div className="research-head">
        <div>
          <h1>Sources</h1>
          <div className="muted">{list.length === 0 && !query ? "Where your facts came from: censuses, certificates, letters, websites." : `${list.length} ${list.length === 1 ? "source" : "sources"}, cited in ${total} ${total === 1 ? "place" : "places"}.`}</div>
        </div>
        <span className="spacer" />
        <button className="btn primary" onClick={() => { setDraft(emptySource()); setAdding(true); }}><Icon name="plus" /> Add a source</button>
      </div>
      <div className="search">
        <input placeholder="Search sources…" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search sources" />
      </div>
      {list.length === 0 ? (
        <div className="empty">{query ? "No source matches that." : "No sources yet. Add one here, or use “Add a source” under any fact on a person's page."}</div>
      ) : (
        <ul className="sources-rows">
          {list.map((s) => (
            <li key={s.id}>
              <button className="source-open" onClick={() => show(s.id)}>
                <Icon name="book" />
                <span className="who">
                  <span className="name">{s.title}</span>
                  <span className="years">{[s.author, s.publication, s.repository].filter(Boolean).join(" · ")}</span>
                </span>
                <span className="count muted">{s.citation_count === 0 ? "not cited yet" : s.citation_count === 1 ? "cited once" : `cited ${s.citation_count} times`}</span>
              </button>
            </li>
          ))}
        </ul>
      )}

      <Dialog
        open={adding}
        title="Add a source"
        onClose={() => setAdding(false)}
        wide
        footer={<><button className="btn" onClick={() => setAdding(false)}>Cancel</button><button className="btn primary" disabled={busy} onClick={save}>Add</button></>}
      >
        <SourceFields value={draft} onChange={setDraft} autoFocus />
      </Dialog>

      <Dialog
        open={open != null}
        title={open?.source.title ?? "Source"}
        onClose={() => setOpen(null)}
        wide
        footer={
          <>
            <button className="btn danger left" disabled={busy} onClick={() => setConfirm(true)}>Remove this source</button>
            <button className="btn" onClick={() => setOpen(null)}>Cancel</button>
            <button className="btn primary" disabled={busy} onClick={save}>Save</button>
          </>
        }
      >
        {open && (
          <>
            {confirm && (
              <div className="confirm-box">
                <p>Remove “{open.source.title}”? {open.uses.length > 0 ? `It is cited in ${open.uses.length} ${open.uses.length === 1 ? "place" : "places"}; those citations go too.` : "It is not cited anywhere."}</p>
                <div className="row"><button className="btn" onClick={() => setConfirm(false)}>Keep it</button><button className="btn danger" onClick={remove}>Remove</button></div>
              </div>
            )}
            <SourceFields value={draft} onChange={setDraft} />
            <h3 className="uses-title">Used for</h3>
            {open.uses.length === 0 ? <div className="muted">Nothing cites this source yet.</div> : (
              <ul className="uses">
                {open.uses.map((u) => (
                  <li key={u.citation_id}>
                    {u.person_id != null
                      ? <button className="btn link" onClick={() => { setOpen(null); onOpenPerson(u.person_id!); }}>{u.person_name}</button>
                      : <span>{u.person_name}</span>}
                    <span className="muted"> · {u.what}{u.page ? ` · ${u.page}` : ""}</span>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      </Dialog>
    </div>
  );
}
