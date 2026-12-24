import { useEffect, useState } from "react";
import { api, treeGraph, FactEvent, Family, fullName, PersonDetail, PersonSummary, TreeGraph } from "../lib/api";
import { Icon } from "../components/Icons";

export type PrintKind = "family" | "pedigree";

/**
 * Paper output, previewed on screen as a white sheet and sent to the system print dialog
 * with the Print button. Two layouts, both classics from the paper era of genealogy:
 * the family group sheet (one couple and their children) and the four-generation pedigree chart.
 */
export function PrintSheet({ kind, focusId, familyId, treeName, onBack, onError }: {
  kind: PrintKind;
  focusId: number;
  familyId: number | null;
  treeName: string;
  onBack: () => void;
  onError: (e: unknown) => void;
}) {
  const [focus, setFocus] = useState<PersonDetail | null>(null);
  const [chosenFamily, setChosenFamily] = useState<number | null>(familyId);

  useEffect(() => { api.getPerson(focusId).then(setFocus).catch(onError); }, [focusId, onError]);

  const print = () => api.printPage().catch(onError);
  const title = kind === "family" ? "Family group sheet" : "Pedigree chart";
  const families = focus?.families ?? [];
  const family = families.find((f) => f.id === chosenFamily) ?? families[0] ?? null;
  const spouseOf = (f: Family) => (f.partner1?.id === focusId ? f.partner2 : f.partner1);

  return (
    <div className="print-screen">
      <div className="print-bar">
        <button className="btn" onClick={onBack}><Icon name="back" /> Back</button>
        <strong>{title}</strong>
        {kind === "family" && families.length > 1 && (
          <label className="muted">With
            <select value={family?.id ?? ""} onChange={(e) => setChosenFamily(Number(e.target.value))}>
              {families.map((f) => <option key={f.id} value={f.id}>{spouseOf(f) ? fullName(spouseOf(f)!) : "no spouse recorded"}</option>)}
            </select>
          </label>
        )}
        <span className="spacer" />
        <span className="muted hint">To make a PDF instead, choose “Save as PDF” in the print window.</span>
        <button className="btn primary" onClick={print}><Icon name="print" /> Print…</button>
      </div>
      <div className="print-page">
        <div className="sheet">
          {!focus ? <p className="muted">Loading…</p>
            : kind === "family" ? <GroupSheet focus={focus} family={family} onError={onError} />
            : <Pedigree focus={focus} onError={onError} />}
          <footer className="sheet-foot">
            <span>{treeName}</span>
            <span>Printed {new Date().toLocaleDateString(undefined, { year: "numeric", month: "long", day: "numeric" })}</span>
          </footer>
        </div>
      </div>
    </div>
  );
}

// ---------- shared ----------

const event = (d: PersonDetail | null, kind: string): FactEvent | undefined => d?.events.find((e) => e.kind === kind);
const displayName = (p: { title?: string; given_names: string; surname: string }) => `${p.title ? p.title + " " : ""}${fullName(p)}`.trim();

// ---------- family group sheet ----------

function GroupSheet({ focus, family, onError }: { focus: PersonDetail; family: Family | null; onError: (e: unknown) => void }) {
  const [spouse, setSpouse] = useState<PersonDetail | null>(null);
  const [children, setChildren] = useState<PersonDetail[] | null>(null);
  const spouseSummary = family ? (family.partner1?.id === focus.person.id ? family.partner2 : family.partner1) : null;

  useEffect(() => {
    let live = true;
    setChildren(null);
    const loads = [
      spouseSummary ? api.getPerson(spouseSummary.id) : Promise.resolve(null),
      ...(family?.children ?? []).map((c) => api.getPerson(c.person.id)),
    ];
    Promise.all(loads).then(([s, ...kids]) => { if (live) { setSpouse(s); setChildren(kids as PersonDetail[]); } }).catch(onError);
    return () => { live = false; };
  }, [family?.id, spouseSummary?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // Husband first, as on the paper forms. With no clear answer the person we came from goes first.
  const focusFirst = focus.person.sex === "male" || !spouseSummary || spouseSummary.sex !== "male";
  const first = focusFirst ? focus : spouse;
  const second = focusFirst ? spouse : focus;
  const role = (d: PersonDetail | null, fallback: string) => d ? (d.person.sex === "male" ? "Husband" : d.person.sex === "female" ? "Wife" : "Partner") : fallback;
  const coupleName = [first, second].filter((d): d is PersonDetail => !!d).map((d) => fullName(d.person)).join(" and ");

  return (
    <div className="fgs">
      <h1>Family Group Sheet</h1>
      <p className="sheet-sub">{coupleName}</p>

      <PersonBlock role={role(first, "Husband")} detail={first} otherFamily={family} />
      <PersonBlock role={role(second, second ? "Wife" : (first?.person.sex === "female" ? "Husband" : "Wife"))} detail={second} otherFamily={family} />

      <section className="fgs-block">
        <h2>Marriage</h2>
        <table className="fgs-facts">
          <tbody>
            {family && family.events.length ? family.events.map((e) => (
              <tr key={e.id}><th>{e.label}</th><td>{e.date_display || <Blank />}</td><td>{e.place || <Blank />}</td></tr>
            )) : (
              <tr><th>Married</th><td><Blank /></td><td><Blank /></td></tr>
            )}
          </tbody>
        </table>
      </section>

      <section className="fgs-block">
        <h2>Children</h2>
        {children == null ? <p className="muted">Loading…</p> : children.length === 0 ? <p className="muted">No children recorded.</p> : (
          <table className="fgs-children">
            <thead>
              <tr><th>#</th><th>Name</th><th>Born</th><th>Died</th><th>Spouse</th></tr>
            </thead>
            <tbody>
              {children.map((c, i) => {
                const rel = family?.children.find((x) => x.person.id === c.person.id)?.relationship;
                const birth = event(c, "birth"); const death = event(c, "death");
                return (
                  <tr key={c.person.id}>
                    <td className="num">{i + 1}</td>
                    <td className="name">
                      <span className="sex">{c.person.sex === "male" ? "M" : c.person.sex === "female" ? "F" : ""}</span>
                      {displayName(c.person)}{rel && rel !== "biological" ? <span className="rel"> ({rel})</span> : null}
                    </td>
                    <td><DatePlace e={birth} /></td>
                    <td>{c.person.is_living && !death ? <span className="muted">Living</span> : <DatePlace e={death} />}</td>
                    <td>
                      {c.families.length === 0 ? <Blank /> : c.families.map((f) => {
                        const sp = f.partner1?.id === c.person.id ? f.partner2 : f.partner1;
                        const m = f.events.find((e) => e.kind === "marriage");
                        return <div key={f.id}>{sp ? fullName(sp) : <span className="muted">—</span>}{m?.date_display ? <span className="muted"> m. {m.date_display}</span> : null}</div>;
                      })}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </section>
    </div>
  );
}

function PersonBlock({ role, detail, otherFamily }: { role: string; detail: PersonDetail | null; otherFamily: Family | null }) {
  if (!detail) {
    return (
      <section className="fgs-block">
        <h2><span className="role">{role}</span> <Blank wide /></h2>
      </section>
    );
  }
  const p = detail.person;
  const parents = detail.parent_families[0];
  const father = parents ? [parents.partner1, parents.partner2].find((x) => x?.sex === "male") ?? (parents.partner1?.sex !== "female" ? parents.partner1 : null) : null;
  const mother = parents ? [parents.partner1, parents.partner2].find((x) => x?.sex === "female") ?? (parents.partner2 && parents.partner2.id !== father?.id ? parents.partner2 : null) : null;
  const others = detail.families.filter((f) => f.id !== otherFamily?.id).map((f) => (f.partner1?.id === p.id ? f.partner2 : f.partner1)).filter((x): x is PersonSummary => !!x);
  const birth = event(detail, "birth"), chr = event(detail, "christening"), death = event(detail, "death"), burial = event(detail, "burial");
  return (
    <section className="fgs-block">
      <h2><span className="role">{role}</span> {displayName(p)}{p.maiden_name && p.maiden_name !== p.surname ? <span className="maiden"> (née {p.maiden_name})</span> : null}</h2>
      <table className="fgs-facts">
        <tbody>
          <tr><th>Born</th><td>{birth?.date_display || <Blank />}</td><td>{birth?.place || <Blank />}</td></tr>
          {chr && <tr><th>Christened</th><td>{chr.date_display || <Blank />}</td><td>{chr.place || <Blank />}</td></tr>}
          {p.is_living && !death
            ? <tr><th>Died</th><td colSpan={2} className="muted">Living</td></tr>
            : <tr><th>Died</th><td>{death?.date_display || <Blank />}</td><td>{death?.place || <Blank />}</td></tr>}
          {(burial || (!p.is_living)) && <tr><th>Buried</th><td>{burial?.date_display || <Blank />}</td><td>{burial?.place || <Blank />}</td></tr>}
          <tr><th>Father</th><td colSpan={2}>{father ? displayName(father) : <Blank wide />}</td></tr>
          <tr><th>Mother</th><td colSpan={2}>{mother ? displayName(mother) : <Blank wide />}</td></tr>
          {others.length > 0 && <tr><th>Other spouses</th><td colSpan={2}>{others.map(fullName).join("; ")}</td></tr>}
        </tbody>
      </table>
    </section>
  );
}

function DatePlace({ e }: { e: FactEvent | undefined }) {
  if (!e || (!e.date_display && !e.place)) return <Blank />;
  return <><div>{e.date_display}</div>{e.place ? <div className="place">{e.place}</div> : null}</>;
}

/** A line to write on, as the paper forms had. */
function Blank({ wide }: { wide?: boolean }) {
  return <span className={`blank${wide ? " wide" : ""}`} aria-label="not recorded" />;
}

// ---------- pedigree chart ----------

interface PedNode { num: number; gen: number; person: PersonSummary | null; father: PedNode | null; mother: PedNode | null }

const GENERATIONS = 4;

function buildPedigree(graph: TreeGraph, rootId: number): PedNode {
  const people = new Map(graph.people.map((p) => [p.id, p]));
  const parentsOf = (id: number | null): [PersonSummary | null, PersonSummary | null] => {
    if (id == null) return [null, null];
    const fam = graph.families.find((f) => f.children.some((c) => c.person_id === id));
    if (!fam) return [null, null];
    const a = fam.partner1_id != null ? people.get(fam.partner1_id) ?? null : null;
    const b = fam.partner2_id != null ? people.get(fam.partner2_id) ?? null : null;
    // Father on top, mother below. When sex is unknown, keep the recorded order.
    if (a?.sex === "female" || b?.sex === "male") return [b, a];
    return [a, b];
  };
  const node = (person: PersonSummary | null, num: number, gen: number): PedNode => {
    if (gen >= GENERATIONS - 1) return { num, gen, person, father: null, mother: null };
    const [f, m] = parentsOf(person?.id ?? null);
    return { num, gen, person, father: node(f, num * 2, gen + 1), mother: node(m, num * 2 + 1, gen + 1) };
  };
  return node(people.get(rootId) ?? null, 1, 0);
}

function Pedigree({ focus, onError }: { focus: PersonDetail; onError: (e: unknown) => void }) {
  const [root, setRoot] = useState<PedNode | null>(null);
  useEffect(() => { treeGraph().then((g) => setRoot(buildPedigree(g, focus.person.id))).catch(onError); }, [focus.person.id, onError]);
  if (!root) return <p className="muted">Loading…</p>;
  return (
    <div className="pedigree">
      <h1>Pedigree Chart</h1>
      <p className="sheet-sub">{displayName(focus.person)} and {GENERATIONS - 1} generations of ancestors</p>
      <div className="ped-chart"><PedBranch node={root} /></div>
      <p className="ped-key muted">Numbers follow the usual chart order: a person's father is twice their number, their mother one more.</p>
    </div>
  );
}

function PedBranch({ node }: { node: PedNode }) {
  const p = node.person;
  const living = p?.is_living && !p.death_display;
  return (
    <div className={`ped-node gen${node.gen}${node.father ? "" : " leaf"}`}>
      <div className={`ped-box ${p?.sex ?? "unknown"}${p ? "" : " nobody"}`}>
        <span className="num">{node.num}</span>
        <div className="name">{p ? displayName(p) : "\u00a0"}</div>
        <div className="line"><span className="k">b.</span> {p?.birth_display ?? ""}</div>
        <div className="line"><span className="k">d.</span> {living ? <span className="muted">living</span> : (p?.death_display ?? "")}</div>
      </div>
      {node.father && node.mother && (
        <div className="ped-parents">
          <PedBranch node={node.father} />
          <PedBranch node={node.mother} />
        </div>
      )}
    </div>
  );
}
