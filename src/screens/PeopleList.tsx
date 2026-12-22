import { useEffect, useState } from "react";
import { api, emptyNewPerson, fullName, lifeSpan, NewPerson, PersonSummary } from "../lib/api";
import { Avatar, Dialog } from "../components/ui";
import { PersonForm } from "../components/PersonForm";

export function PeopleList({ refreshKey, onOpenPerson, onChanged, onError }: {
  refreshKey: number;
  onOpenPerson: (id: number) => void;
  onChanged: () => void;
  onError: (e: unknown) => void;
}) {
  const [query, setQuery] = useState("");
  const [people, setPeople] = useState<PersonSummary[]>([]);
  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState<NewPerson>(emptyNewPerson());
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api.listPeople(query).then(setPeople).catch(onError);
  }, [query, refreshKey, onError]);

  const add = async () => {
    setBusy(true);
    try {
      const p = await api.createPerson(draft);
      setAdding(false);
      setDraft(emptyNewPerson());
      onChanged();
      onOpenPerson(p.id);
    } catch (e) { onError(e); } finally { setBusy(false); }
  };

  return (
    <div className="content narrow">
      <div className="search">
        <input placeholder="Search by name…" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search people" />
        <button className="btn primary" onClick={() => setAdding(true)}><span className="icon">＋</span> Add a person</button>
      </div>

      {people.length === 0 ? (
        <div className="empty">
          {query ? "No one matches that name." : "No one in the tree yet. Start by adding yourself or a parent."}
        </div>
      ) : (
        <ul className="people">
          {people.map((p) => (
            <li key={p.id}>
              <button onClick={() => onOpenPerson(p.id)}>
                <Avatar sex={p.sex} name={fullName(p)} mediaId={p.profile_media_id} />
                <span className="name">{fullName(p)}</span>
                <span className="years">{lifeSpan(p)}</span>
              </button>
            </li>
          ))}
        </ul>
      )}

      <Dialog
        open={adding}
        title="Add a person"
        onClose={() => setAdding(false)}
        footer={
          <>
            <button className="btn" onClick={() => setAdding(false)}>Cancel</button>
            <button className="btn primary" disabled={busy} onClick={add}>Add</button>
          </>
        }
      >
        <PersonForm value={draft} onChange={setDraft} autoFocus />
      </Dialog>
    </div>
  );
}
