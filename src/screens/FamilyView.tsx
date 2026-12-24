import { useCallback, useEffect, useState } from "react";
import { api, Family, FactEvent, fullName, PersonDetail, PersonRef, PersonSummary } from "../lib/api";
import { Avatar } from "../components/ui";
import { Icon } from "../components/Icons";
import { PersonPicker, sexDefaultFor } from "../components/PersonPicker";
import { ageText } from "../lib/age";
import { Place } from "../components/MapLink";

/**
 * The Legacy-style family view: one couple side by side, each with their parents above,
 * the marriage between them and their children listed below. Clicking a parent moves the
 * view up a generation; clicking a child moves it down to that child's own family.
 */
export function FamilyView({ focusId, homeId, refreshKey, onFocusChange, onOpenPerson, onShowTree, onPrint, onChanged, onError }: {
  focusId: number;
  homeId: number | null;
  refreshKey: number;
  onFocusChange: (id: number) => void;
  onOpenPerson: (id: number) => void;
  onShowTree: (id: number) => void;
  onPrint: (kind: "family" | "pedigree", focusId: number, familyId: number | null) => void;
  onChanged: () => void;
  onError: (e: unknown) => void;
}) {
  const [detail, setDetail] = useState<PersonDetail | null>(null);
  const [familyIndex, setFamilyIndex] = useState(0);
  const [spouseDetail, setSpouseDetail] = useState<PersonDetail | null>(null);
  const [picker, setPicker] = useState<null | { kind: "spouse" } | { kind: "child"; familyId: number | null }>(null);

  const load = useCallback(() => api.getPerson(focusId).then((d) => { setDetail(d); setFamilyIndex(0); }).catch(onError), [focusId, onError]);
  useEffect(() => { load(); }, [load, refreshKey]);

  const focus = detail?.person ?? null;
  const families = detail?.families ?? [];
  const family: Family | null = families[Math.min(familyIndex, Math.max(families.length - 1, 0))] ?? null;
  const spouse: PersonSummary | null = family ? (family.partner1?.id === focusId ? family.partner2 : family.partner1) : null;

  useEffect(() => {
    if (!spouse) { setSpouseDetail(null); return; }
    let live = true;
    api.getPerson(spouse.id).then((d) => { if (live) setSpouseDetail(d); }).catch(() => {});
    return () => { live = false; };
  }, [spouse?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!detail || !focus) return <div className="family-screen"><p className="muted">Loading…</p></div>;

  const focusSummary: PersonSummary = {
    id: focus.id, given_names: focus.given_names, surname: focus.surname, sex: focus.sex, is_living: focus.is_living,
    profile_media_id: focus.profile_media_id,
    birth_display: detail.events.find((e) => e.kind === "birth")?.date_display ?? "",
    birth_sort: detail.events.find((e) => e.kind === "birth")?.date_sort ?? null,
    death_display: detail.events.find((e) => e.kind === "death")?.date_display ?? "",
    death_sort: detail.events.find((e) => e.kind === "death")?.date_sort ?? null,
  };
  const birthPlace = (d: PersonDetail | null) => d?.events.find((e) => e.kind === "birth")?.place ?? "";
  const deathPlace = (d: PersonDetail | null) => d?.events.find((e) => e.kind === "death")?.place ?? "";

  // Legacy puts the husband on the left. With no clear answer, the person we came from goes left.
  const focusLeft = focus.sex === "male" || !spouse || spouse.sex !== "male";
  const left = focusLeft ? { p: focusSummary, d: detail } : { p: spouse!, d: spouseDetail };
  const right = focusLeft ? (spouse ? { p: spouse, d: spouseDetail } : null) : { p: focusSummary, d: detail };

  const pick = async (ref: PersonRef) => {
    if (!picker) return;
    try {
      if (picker.kind === "spouse") await api.addSpouse(focusId, ref);
      else await api.addChild(focusId, picker.familyId, ref);
      setPicker(null); onChanged(); load();
    } catch (e) { onError(e); }
  };
  const childSurname = focus.sex === "male" ? focus.surname : spouse?.sex === "male" ? spouse.surname : focus.surname;

  return (
    <div className="family-screen">
      <div className="family-tools">
        <button className="btn" onClick={() => onPrint("family", focusId, family?.id ?? null)} title="A family group sheet: this couple, their facts and their children, laid out for paper"><Icon name="print" /> Print family sheet</button>
        <button className="btn" onClick={() => onPrint("pedigree", focusId, null)} title={`Four generations of ${fullName(focus)}'s ancestors on one page`}><Icon name="print" /> Print pedigree chart</button>
      </div>
      <div className="family-couple">
        <Side who={left.p} detail={left.d} place={[birthPlace(left.d), deathPlace(left.d)]} onFocusChange={onFocusChange} onOpenPerson={onOpenPerson} onShowTree={onShowTree} isFocus={left.p.id === focusId} isHome={left.p.id === homeId} />

        <div className="family-middle">
          {family ? (
            <>
              <Marriage events={family.events} />
              {families.length > 1 && (
                <div className="family-spouses">
                  <button className="btn round" aria-label="Previous spouse" disabled={familyIndex === 0} onClick={() => setFamilyIndex(familyIndex - 1)}>‹</button>
                  <span className="muted">Spouse {familyIndex + 1} of {families.length}</span>
                  <button className="btn round" aria-label="Next spouse" disabled={familyIndex >= families.length - 1} onClick={() => setFamilyIndex(familyIndex + 1)}>›</button>
                </div>
              )}
              <button className="btn link" onClick={() => onOpenPerson(focusId)}>{family.events.length ? "Edit marriage details" : "Add marriage details"}</button>
            </>
          ) : (
            <span className="muted">No spouse recorded</span>
          )}
        </div>

        {right ? (
          <Side who={right.p} detail={right.d} place={[birthPlace(right.d), deathPlace(right.d)]} onFocusChange={onFocusChange} onOpenPerson={onOpenPerson} onShowTree={onShowTree} isFocus={right.p.id === focusId} isHome={right.p.id === homeId} />
        ) : (
          <div className="family-card empty">
            <button className="btn" onClick={() => setPicker({ kind: "spouse" })}><Icon name="plus" /> Add spouse</button>
          </div>
        )}
      </div>

      <section className="family-children">
        <div className="family-children-head">
          <h2>Children {family && family.children.length ? <span className="muted">({family.children.length})</span> : null}</h2>
          <button className="btn" onClick={() => setPicker({ kind: "child", familyId: family?.id ?? null })}><Icon name="plus" /> Add child</button>
        </div>
        {family && family.children.length > 0 ? (
          <ol className="family-child-list">
            {family.children.map((c, i) => (
              <li key={c.person.id}>
                <span className="num">{i + 1}</span>
                <button className="family-child" onClick={() => onFocusChange(c.person.id)} title={`Show ${fullName(c.person)}'s own family`}>
                  <Avatar sex={c.person.sex} name={fullName(c.person)} mediaId={c.person.profile_media_id} />
                  <span className="child-name">{fullName(c.person)}{c.relationship !== "biological" ? <span className="tag">{c.relationship}</span> : null}</span>
                  <span className="child-dates muted">
                    {[
                      c.person.birth_display ? `Born ${c.person.birth_display}` : "",
                      c.person.death_display ? `Died ${c.person.death_display}` : "",
                      ageText(c.person),
                    ].filter(Boolean).join(" · ") || (!c.person.is_living ? "No dates yet" : "")}
                  </span>
                </button>
                <button className="btn link" onClick={() => onOpenPerson(c.person.id)}>Details</button>
              </li>
            ))}
          </ol>
        ) : (
          <p className="muted family-none">{family ? "No children recorded for this couple." : "Add a spouse first, or add a child to record a single parent."}</p>
        )}
      </section>

      <PersonPicker
        open={picker !== null}
        title={picker?.kind === "spouse" ? `Add spouse of ${fullName(focus)}` : `Add child of ${fullName(focus)}${spouse ? ` and ${fullName(spouse)}` : ""}`}
        excludeIds={[focusId, ...(spouse ? [spouse.id] : [])]}
        defaults={picker?.kind === "spouse" ? sexDefaultFor("spouse-of", focus.sex) : { surname: childSurname }}
        onPick={pick}
        onClose={() => setPicker(null)}
      />
    </div>
  );
}

function Side({ who, detail, place, isFocus, isHome, onFocusChange, onOpenPerson, onShowTree }: {
  who: PersonSummary; detail: PersonDetail | null; place: [string, string]; isFocus: boolean; isHome: boolean;
  onFocusChange: (id: number) => void; onOpenPerson: (id: number) => void; onShowTree: (id: number) => void;
}) {
  const parents = (detail?.parent_families ?? []).flatMap((f) => [f.partner1, f.partner2]).filter((p): p is PersonSummary => !!p);
  const word = who.sex === "male" ? "Son of" : who.sex === "female" ? "Daughter of" : "Child of";
  const age = ageText(who);
  return (
    <div className={`family-card ${who.sex}${isFocus ? " focus" : ""}`}>
      <div className="family-parents">
        {parents.length ? (
          <>
            <span className="muted">{word} </span>
            {parents.map((p, i) => (
              <span key={p.id}>
                {i > 0 && <span className="muted"> and </span>}
                <button className="btn link parent" onClick={() => onFocusChange(p.id)} title={`Show ${fullName(p)}'s family`}><Icon name="back" size="0.9em" className="up" /> {fullName(p)}</button>
              </span>
            ))}
          </>
        ) : (
          <span className="muted">{detail ? "Parents not recorded" : " "}</span>
        )}
      </div>
      <div className="family-person">
        <Avatar sex={who.sex} name={fullName(who)} mediaId={who.profile_media_id} size="lg" />
        <div>
          <h2><button className="namelink" onClick={() => onOpenPerson(who.id)}>{fullName(who)}</button>{isHome ? <span className="home-tag" title="The tree opens on this person's family"><Icon name="home" size="0.9em" /> Home</span> : null}</h2>
          <div className="family-dates">
            <div>{who.birth_display ? <><span className="muted">Born</span> {who.birth_display}{place[0] ? <span className="muted">, <Place text={place[0]} /></span> : null}</> : <span className="muted">Birth not recorded</span>}</div>
            {who.death_display || !who.is_living
              ? <div>{who.death_display ? <><span className="muted">Died</span> {who.death_display}{place[1] ? <span className="muted">, <Place text={place[1]} /></span> : null}{age ? <span className="muted"> ({age.toLowerCase()})</span> : null}</> : <span className="muted">Death not recorded</span>}</div>
              : <div className="muted">Living{age ? ` · ${age}` : ""}</div>}
          </div>
        </div>
      </div>
      <div className="family-actions">
        <button className="btn" onClick={() => onOpenPerson(who.id)}>Open details</button>
        <button className="btn" onClick={() => onShowTree(who.id)}><Icon name="tree" /> Tree</button>
      </div>
    </div>
  );
}

function Marriage({ events }: { events: FactEvent[] }) {
  if (!events.length) return <span className="muted">No marriage details</span>;
  return (
    <div className="family-marriage">
      <span className="rings" aria-hidden="true">⚭</span>
      {events.map((e) => (
        <div key={e.id}><strong>{e.label}</strong>{e.date_display ? ` ${e.date_display}` : ""}{e.place ? <span className="muted">, <Place text={e.place} /></span> : null}</div>
      ))}
    </div>
  );
}
