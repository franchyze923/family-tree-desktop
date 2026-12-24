import { useCallback, useEffect, useRef, useState } from "react";
import {
  api, EventInput, factLabel, Family, FactEvent, fullName, Gap, lifeSpan, NewPerson, PersonDetail, PersonRef, PersonSummary, research,
} from "../lib/api";
import { ResearchStrip } from "../components/Research";
import { Avatar, Dialog } from "../components/ui";
import { PersonForm } from "../components/PersonForm";
import { PersonPicker, sexDefaultFor } from "../components/PersonPicker";
import { FactDialog } from "../components/FactDialog";
import { AvatarButton, MissingPhotoList, PhotoSection, pickProfilePhoto } from "../components/Photos";
import { Icon } from "../components/Icons";
import { Place } from "../components/MapLink";
import { CitationList } from "../components/Sources";
import { LinkList } from "../components/Links";

type Picker =
  | { kind: "parent"; role: "father" | "mother" }
  | { kind: "spouse" }
  | { kind: "child"; familyId: number | null; otherParent: PersonSummary | null };

export function PersonPage({ id, startGap, onOpenPerson, onShowTree, onShowFamily, onPrint, isHome, onSetHome, onDeleted, onChanged, onError, notify }: {
  onShowFamily: (id: number) => void;
  onPrint: (id: number) => void;
  isHome: boolean;
  onSetHome: (id: number | null) => void;
  id: number;
  /** A gap chosen on the "To find out" screen: open the matching dialog straight away. */
  startGap?: Gap | null;
  onOpenPerson: (id: number) => void;
  onShowTree: (id: number) => void;
  onDeleted: (id: number, name: string) => void;
  onChanged: () => void;
  onError: (e: unknown) => void;
  notify: (text: string, action?: { label: string; run: () => void }) => void;
}) {
  const [detail, setDetail] = useState<PersonDetail | null>(null);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<NewPerson | null>(null);
  const [picker, setPicker] = useState<Picker | null>(null);
  const [fact, setFact] = useState<{ owner: "person" | "family"; ownerId: number; existing: FactEvent | null; presetKind?: string } | null>(null);
  const [photosOpen, setPhotosOpen] = useState(0);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [photoKey, setPhotoKey] = useState(0);
  const [uploading, setUploading] = useState(false);

  /** Click on the big circle: pick one photo, attach it and make it the profile photo. */
  const uploadProfilePhoto = async () => {
    try {
      setUploading(true);
      const mediaId = await pickProfilePhoto(id);
      if (mediaId == null) return;
      setDetail((d) => (d ? { ...d, person: { ...d.person, profile_media_id: mediaId } } : d));
      setPhotoKey((k) => k + 1);
      onChanged();
      notify("Profile photo set.");
    } catch (e) { onError(e); } finally { setUploading(false); }
  };

  const load = useCallback(() => api.getPerson(id).then(setDetail).catch(onError), [id, onError]);
  useEffect(() => { load(); }, [load]);

  /** Jump to the right dialog for a missing item. */
  const fillGap = useCallback((g: Gap, d: PersonDetail) => {
    const existingOf = (kind: string) => d.events.find((e) => e.kind === kind) ?? null;
    switch (g.item) {
      case "birth_date": case "birth_place":
        setFact({ owner: "person", ownerId: id, existing: existingOf("birth"), presetKind: "birth" }); break;
      case "death_date": case "death_place":
        setFact({ owner: "person", ownerId: id, existing: existingOf("death"), presetKind: "death" }); break;
      case "burial_place":
        setFact({ owner: "person", ownerId: id, existing: existingOf("burial"), presetKind: "burial" }); break;
      case "father": setPicker({ kind: "parent", role: "father" }); break;
      case "mother": setPicker({ kind: "parent", role: "mother" }); break;
      case "marriage_date": case "marriage_place": {
        const fam = d.families.find((f) => f.id === g.family_id);
        if (fam) setFact({ owner: "family", ownerId: fam.id, existing: fam.events.find((e) => e.kind === "marriage") ?? null, presetKind: "marriage" });
        break;
      }
      case "photo": setPhotosOpen((n) => n + 1); break;
    }
  }, [id]);
  const startedGap = useRef<string | null>(null);
  useEffect(() => {
    if (detail && startGap && startedGap.current !== startGap.key) { startedGap.current = startGap.key; fillGap(startGap, detail); }
  }, [detail, startGap, fillGap]);

  const dismissGap = async (g: Gap, note: string) => {
    try { setDetail(await research.dismiss(id, g.key, note)); onChanged(); } catch (e) { onError(e); }
  };
  const undismissGap = async (key: string) => {
    try { setDetail(await research.undismiss(id, key)); onChanged(); } catch (e) { onError(e); }
  };
  const researchTimer = useRef<number | undefined>(undefined);
  const onResearchNotes = (text: string) => {
    if (!detail) return;
    setDetail({ ...detail, person: { ...detail.person, research_notes: text } });
    window.clearTimeout(researchTimer.current);
    researchTimer.current = window.setTimeout(() => research.updateNotes(id, text).catch(onError), 600);
  };

  const refresh = (d?: PersonDetail) => { if (d) setDetail(d); else load(); onChanged(); };

  // Notes autosave, debounced.
  const notesTimer = useRef<number | undefined>(undefined);
  const onNotes = (text: string) => {
    if (!detail) return;
    setDetail({ ...detail, person: { ...detail.person, notes: text } });
    window.clearTimeout(notesTimer.current);
    notesTimer.current = window.setTimeout(() => api.updatePersonNotes(id, text).catch(onError), 600);
  };

  if (!detail) return <div className="content"><div className="empty">Loading…</div></div>;
  const { person, events, parent_families, families } = detail;
  const name = fullName(person);
  const birth = events.find((e) => e.kind === "birth");
  const death = events.find((e) => e.kind === "death");

  const startEdit = () => {
    setDraft({
      given_names: person.given_names, surname: person.surname, title: person.title, maiden_name: person.maiden_name, nickname: person.nickname,
      sex: person.sex, is_living: person.is_living, notes: person.notes,
      birth_date: birth?.date_text ?? "", birth_place: birth?.place ?? "",
      death_date: death?.date_text ?? "", death_place: death?.place ?? "",
    });
    setEditing(true);
  };

  const saveEdit = async () => {
    if (!draft) return;
    try { refresh(await api.updatePerson(id, draft)); setEditing(false); } catch (e) { onError(e); }
  };

  const pick = async (ref: PersonRef) => {
    if (!picker) return;
    try {
      let d: PersonDetail;
      if (picker.kind === "parent") d = await api.addParent(id, ref);
      else if (picker.kind === "spouse") d = await api.addSpouse(id, ref);
      else d = await api.addChild(id, picker.familyId, ref);
      refresh(d);
      setPicker(null);
    } catch (e) { onError(e); }
  };

  const saveFact = async (input: EventInput) => {
    if (!fact) return;
    try {
      if (fact.existing) await api.updateEvent(fact.existing.id, input);
      else await api.addEvent(fact.owner, fact.ownerId, input);
      setFact(null);
      refresh();
    } catch (e) { onError(e); }
  };

  const deleteFact = async () => {
    if (!fact?.existing) return;
    try { await api.deleteEvent(fact.existing.id); setFact(null); refresh(); } catch (e) { onError(e); }
  };

  const removePerson = async () => {
    try { await api.deletePerson(id); setConfirmDelete(false); onDeleted(id, name); } catch (e) { onError(e); }
  };

  const parents = parent_families.flatMap((f) => [f.partner1, f.partner2]).filter((p): p is PersonSummary => !!p);
  const hasFather = parents.some((p) => p.sex === "male");
  const hasMother = parents.some((p) => p.sex === "female");
  const parentSlotsOpen = parent_families.length === 0 || parent_families.some((f) => !f.partner1 || !f.partner2);

  const otherPartner = (f: Family) => (f.partner1?.id === id ? f.partner2 : f.partner1);
  // Children usually take the father's surname; fall back to this person's.
  const childSurname = (() => {
    if (picker?.kind !== "child") return person.surname;
    if (person.sex === "male") return person.surname;
    return picker.otherParent?.sex === "male" ? picker.otherParent.surname : person.surname;
  })();

  const Chip = ({ p, rel }: { p: PersonSummary; rel?: string }) => (
    <button className="chip" onClick={() => onOpenPerson(p.id)}>
      <Avatar sex={p.sex} name={fullName(p)} mediaId={p.profile_media_id} />
      <span>{fullName(p)}</span>
      <span className="years">{lifeSpan(p)}</span>
      {rel && rel !== "biological" && <span className="rel">{rel}</span>}
    </button>
  );

  return (
    <div className="content narrow">
      <div className="person-head">
        <AvatarButton person={person} size="lg" busy={uploading} onClick={uploadProfilePhoto} />
        <div>
          <h1>{person.title ? <span className="title">{person.title} </span> : null}{name}{person.nickname ? <span className="sub"> “{person.nickname}”</span> : null}</h1>
          <div className="sub">
            {person.maiden_name && <>née {person.maiden_name} · </>}
            {birth?.date_display ? `Born ${birth.date_display}` : ""}{birth?.place ? <>, <Place text={birth.place} onError={onError} /></> : null}
            {death ? <> · Died {death.date_display}{death.place ? <>, <Place text={death.place} onError={onError} /></> : null}</> : person.is_living ? " · Living" : ""}
          </div>
          <LinkList personId={id} items={detail.links} onDetail={(d) => { setDetail(d); onChanged(); }} onError={onError} />
        </div>
        <div className="actions">
          <button className="btn" onClick={() => onShowFamily(id)} title="This person with their spouse, parents and children"><Icon name="family" /> Family</button>
          <button className="btn" onClick={() => onShowTree(id)}><Icon name="tree" /> Show in tree</button>
          <button className="btn" onClick={() => onPrint(id)} title="A family group sheet for this person, their spouse and children"><Icon name="print" /> Print</button>
          <button className="btn" onClick={startEdit}><Icon name="edit" /> Edit</button>
          <button className={`btn${isHome ? " on" : ""}`} onClick={() => onSetHome(isHome ? null : id)} aria-pressed={isHome} title={isHome ? "The tree opens on this person's family. Click to stop that." : "Open the tree on this person's family every time"}><Icon name="home" /> {isHome ? "Home person" : "Make home person"}</button>
          <button className="btn danger" onClick={() => setConfirmDelete(true)}>Remove</button>
        </div>
      </div>

      <ResearchStrip gaps={detail.research.gaps} dismissed={detail.research.dismissed} onFill={(g) => fillGap(g, detail)} onDismiss={dismissGap} onUndismiss={undismissGap} />

      <div className="section">
        <div className="section-head">
          <h2>Parents</h2>
          <span className="spacer" />
          {parentSlotsOpen && !hasFather && <button className="btn" onClick={() => setPicker({ kind: "parent", role: "father" })}><Icon name="plus" /> Add father</button>}
          {parentSlotsOpen && !hasMother && <button className="btn" onClick={() => setPicker({ kind: "parent", role: "mother" })}><Icon name="plus" /> Add mother</button>}
        </div>
        <div className="section-body relatives">
          {parents.length === 0 ? <span className="muted">No parents recorded yet.</span> : parents.map((p) => <Chip key={p.id} p={p} />)}
        </div>
      </div>

      <div className="section">
        <div className="section-head">
          <h2>Spouses and children</h2>
          <span className="spacer" />
          <button className="btn" onClick={() => setPicker({ kind: "spouse" })}><Icon name="plus" /> Add spouse</button>
          {families.length <= 1 && (
            <button className="btn" onClick={() => setPicker({ kind: "child", familyId: families[0]?.id ?? null, otherParent: families[0] ? otherPartner(families[0]) : null })}><Icon name="plus" /> Add child</button>
          )}
        </div>
        <div className="section-body">
          {families.length === 0 && <span className="muted">No spouse or children recorded yet.</span>}
          {families.map((f) => {
            const spouse = otherPartner(f);
            const marriage = f.events.find((e) => e.kind === "marriage");
            return (
              <div className="family-block" key={f.id}>
                <div className="family-title">
                  {spouse ? <>With <Chip p={spouse} /></> : <span>Children (no spouse recorded)</span>}
                  {marriage && <span>· married {marriage.date_display}{marriage.place ? <>, <Place text={marriage.place} onError={onError} /></> : null}</span>}
                  <span className="spacer" />
                  <button className="btn link" onClick={() => setFact({ owner: "family", ownerId: f.id, existing: marriage ?? null })}>
                    {marriage ? "Edit marriage" : "Add marriage details"}
                  </button>
                  {families.length > 1 && (
                    <button className="btn link" onClick={() => setPicker({ kind: "child", familyId: f.id, otherParent: spouse })}><Icon name="plus" /> Add child</button>
                  )}
                </div>
                {marriage && <CitationList citations={detail.citations.filter((c) => c.owner_type === "event" && c.owner_id === marriage.id)} ownerType="event" ownerId={marriage.id} what="the marriage" onChanged={load} onError={onError} />}
                <div className="relatives">
                  {f.children.length === 0 ? <span className="muted">No children recorded.</span> : f.children.map((c) => <Chip key={c.person.id} p={c.person} rel={c.relationship} />)}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      <div className="section">
        <div className="section-head">
          <h2>Facts</h2>
          <span className="spacer" />
          <button className="btn" onClick={() => setFact({ owner: "person", ownerId: id, existing: null })}><Icon name="plus" /> Add a fact</button>
        </div>
        <div className="section-body">
          {events.length === 0 ? <span className="muted">No facts yet. Birth and death are added from Edit; other facts here.</span> : (
            <table className="facts">
              <tbody>
                {events.map((e) => (
                  <tr key={e.id}>
                    <th>{factLabel(e)}</th>
                    <td>
                      {e.date_display}{e.date_display && e.place ? ", " : ""}<Place className="place" text={e.place} onError={onError} />
                      {e.description && <div>{e.description}</div>}
                      {e.notes && <div className="muted">{e.notes}</div>}
                      <CitationList citations={detail.citations.filter((c) => c.owner_type === "event" && c.owner_id === e.id)} ownerType="event" ownerId={e.id} what={factLabel(e)} onChanged={load} onError={onError} />
                    </td>
                    <td className="row-actions"><button className="btn link" onClick={() => setFact({ owner: "person", ownerId: id, existing: e })}>Edit</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          <div className="general-sources">
            <CitationList heading="Sources about this person as a whole" citations={detail.citations.filter((c) => c.owner_type === "person" && c.owner_id === id)} ownerType="person" ownerId={id} what="this person" onChanged={load} onError={onError} />
          </div>
        </div>
      </div>

      <PhotoSection
        key={photoKey}
        openPickerSignal={photosOpen}
        ownerType="person"
        ownerId={id}
        profileMediaId={person.profile_media_id}
        onProfileChange={(mid) => { setDetail({ ...detail, person: { ...person, profile_media_id: mid } }); onChanged(); }}
        onError={onError}
        notify={notify}
      />
      <MissingPhotoList
        items={detail.missing_photos}
        onDetail={(d) => { setDetail(d); setPhotoKey((k) => k + 1); onChanged(); }}
        onError={onError}
        notify={notify}
      />

      <div className="section">
        <div className="section-head"><h2>Notes</h2><span className="spacer" /><span className="muted">Saved automatically</span></div>
        <div className="section-body">
          <textarea className="notes" value={person.notes} onChange={(e) => onNotes(e.target.value)} placeholder="Stories, memories, anything worth remembering about this person…" />
        </div>
      </div>

      <div className="section">
        <div className="section-head"><h2>Research notes</h2><span className="spacer" /><span className="muted">Saved automatically</span></div>
        <div className="section-body">
          <textarea className="notes short" value={person.research_notes} onChange={(e) => onResearchNotes(e.target.value)} placeholder="Where you have looked, who you have asked, what to try next…" />
        </div>
      </div>

      {/* Dialogs */}
      <Dialog open={editing} title={`Edit ${name}`} onClose={() => setEditing(false)}
        footer={<><button className="btn" onClick={() => setEditing(false)}>Cancel</button><button className="btn primary" onClick={saveEdit}>Save</button></>}>
        {draft && <PersonForm value={draft} onChange={setDraft} autoFocus />}
      </Dialog>

      <PersonPicker
        open={picker !== null}
        title={picker?.kind === "parent" ? `Add ${picker.role} of ${name}` : picker?.kind === "spouse" ? `Add spouse of ${name}` : `Add child of ${name}`}
        excludeIds={[id]}
        defaults={
          picker?.kind === "parent" ? sexDefaultFor(picker.role)
          : picker?.kind === "spouse" ? sexDefaultFor("spouse-of", person.sex)
          : { surname: childSurname }
        }
        onPick={pick}
        onClose={() => setPicker(null)}
      />

      <FactDialog
        open={fact !== null}
        ownerType={fact?.owner ?? "person"}
        existing={fact?.existing ?? null}
        presetKind={fact?.presetKind}
        onSave={saveFact}
        onDelete={fact?.existing ? deleteFact : undefined}
        onClose={() => setFact(null)}
      />

      <Dialog open={confirmDelete} title={`Remove ${name}?`} onClose={() => setConfirmDelete(false)}
        footer={<><button className="btn" onClick={() => setConfirmDelete(false)}>Keep</button><button className="btn danger" onClick={removePerson}>Remove</button></>}>
        <p>{name} will be removed from the tree, along with their place in any families. You can undo this right afterwards.</p>
        <p className="muted">Their facts and notes are kept in the file in case you change your mind.</p>
      </Dialog>
    </div>
  );
}
