import { useEffect, useState } from "react";
import { api, emptyNewPerson, fullName, lifeSpan, NewPerson, PersonSummary } from "../lib/api";
import { Dialog } from "../components/ui";
import { PersonForm } from "../components/PersonForm";
import { AvatarButton, pickProfilePhoto } from "../components/Photos";
import { GedcomImporter, LastImportReport, MissingPhotosButton } from "../components/GedcomImporter";
import { Icon } from "../components/Icons";
import { GedcomExporter } from "../components/GedcomExporter";

/** The letter a person files under: first letter of the surname, accents stripped. */
function letterOf(p: PersonSummary): string {
  const s = (p.surname || p.given_names).normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim();
  const c = s.charAt(0).toUpperCase();
  if (!c) return "?";
  return /[A-Z]/.test(c) ? c : /\p{L}/u.test(c) ? c : "#";
}

function groupBySurname(people: PersonSummary[]): { letter: string; people: PersonSummary[] }[] {
  const groups: { letter: string; people: PersonSummary[] }[] = [];
  for (const p of people) {
    const letter = letterOf(p);
    const last = groups[groups.length - 1];
    if (last && last.letter === letter) last.people.push(p);
    else groups.push({ letter, people: [p] });
  }
  return groups;
}

export function PeopleList({ refreshKey, treeName, onOpenPerson, onChanged, onError }: {
  refreshKey: number;
  treeName: string;
  onOpenPerson: (id: number) => void;
  onChanged: () => void;
  onError: (e: unknown) => void;
}) {
  const [query, setQuery] = useState("");
  const [people, setPeople] = useState<PersonSummary[]>([]);
  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState<NewPerson>(emptyNewPerson());
  const [busy, setBusy] = useState(false);
  const [importKey, setImportKey] = useState(0);
  const [uploadingId, setUploadingId] = useState<number | null>(null);

  const load = () => api.listPeople(query).then(setPeople).catch(onError);
  useEffect(() => {
    api.listPeople(query).then(setPeople).catch(onError);
  }, [query, refreshKey, onError]);

  const uploadFor = async (personId: number) => {
    try {
      setUploadingId(personId);
      const mediaId = await pickProfilePhoto(personId);
      if (mediaId != null) { await load(); onChanged(); }
    } catch (e) { onError(e); } finally { setUploadingId(null); }
  };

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
        <button className="btn primary" onClick={() => setAdding(true)}><Icon name="plus" /> Add a person</button>
        <GedcomImporter mode="into" label="Import…" peopleCount={people.length} onImported={() => { load(); onChanged(); setImportKey((k) => k + 1); }} onError={onError} />
        <GedcomExporter treeName={treeName} onError={onError} />
      </div>
      <div className="list-tools">
        <MissingPhotosButton refreshKey={importKey} onChanged={() => { load(); onChanged(); }} onError={onError} />
        <LastImportReport onError={onError} refreshKey={importKey} />
      </div>

      {people.length === 0 ? (
        <div className="empty">
          {query ? "No one matches that name." : "No one in the tree yet. Start by adding yourself or a parent."}
        </div>
      ) : (
        <div className="people-groups">
          {groupBySurname(people).map((g, gi) => (
            <section key={`${g.letter}-${gi}`} className="people-group">
              <h2 className="letter" aria-label={`Surnames starting with ${g.letter}`}>{g.letter}</h2>
              <ul className="people">
                {g.people.map((p) => (
                  <li key={p.id} className="person-row">
                    <AvatarButton person={p} busy={uploadingId === p.id} onClick={() => uploadFor(p.id)} />
                    <button className="person-open" onClick={() => onOpenPerson(p.id)}>
                      <span className="name">{fullName(p)}</span>
                      <span className="years">{lifeSpan(p)}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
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
