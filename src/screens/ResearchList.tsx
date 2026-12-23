import { useEffect, useMemo, useState } from "react";
import { Icon } from "../components/Icons";
import { fullName, lifeSpan, Gap, research, ResearchReport, ResearchRow } from "../lib/api";
import { Avatar, Dialog } from "../components/ui";

const SURNAME_ANY = "";

const PLACE_HELP = "Going to a records office, library or cemetery? Type the town and the list narrows to people who were born or died there, so you can see everything still missing for that place.";

export function ResearchList({ onOpenPerson, onError }: {
  onOpenPerson: (id: number, gap?: Gap) => void;
  onError: (e: unknown) => void;
}) {
  const [report, setReport] = useState<ResearchReport | null>(null);
  const [item, setItem] = useState<string>("");
  const [surname, setSurname] = useState<string>(SURNAME_ANY);
  const [place, setPlace] = useState("");
  const [items, setItems] = useState<[string, string][]>([]);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [enabledDraft, setEnabledDraft] = useState<string[]>([]);

  const load = () => research.report().then(setReport).catch(onError);
  useEffect(() => { load(); research.items().then(setItems).catch(() => {}); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const surnames = useMemo(() => {
    const set = new Set<string>();
    report?.rows.forEach((r) => { if (r.person.surname) set.add(r.person.surname); });
    return [...set].sort((a, b) => a.localeCompare(b));
  }, [report]);

  const rows: ResearchRow[] = useMemo(() => {
    if (!report) return [];
    const q = place.trim().toLowerCase();
    return report.rows
      .filter((r) => surname === SURNAME_ANY || r.person.surname === surname)
      .filter((r) => !q || r.death_place.toLowerCase().includes(q) || r.birth_place.toLowerCase().includes(q))
      .map((r) => ({ ...r, gaps: item ? r.gaps.filter((g) => g.item === item) : r.gaps }))
      .filter((r) => r.gaps.length > 0);
  }, [report, item, surname, place]);

  const shown = rows.reduce((n, r) => n + r.gaps.length, 0);

  const openSettings = () => { setEnabledDraft(report?.enabled ?? []); setSettingsOpen(true); };
  const saveSettings = async () => {
    try { await research.setItems(enabledDraft); setSettingsOpen(false); load(); } catch (e) { onError(e); }
  };

  if (!report) return <div className="content"><div className="empty">Looking through the tree…</div></div>;

  return (
    <div className="content research">
      <div className="research-head">
        <div>
          <h1>To find out</h1>
          <div className="muted">
            {report.total === 0 ? "Everything we look for is filled in. Nothing to find!" : `${report.total} thing${report.total === 1 ? "" : "s"} still to find across ${report.rows.length} ${report.rows.length === 1 ? "person" : "people"}.`}
            {shown !== report.total && report.total > 0 ? ` Showing ${shown}.` : ""}
          </div>
        </div>
        <span className="spacer" />
        <button className="btn" onClick={() => window.print()}><Icon name="print" /> Print this list</button>
        <button className="btn" onClick={openSettings}>What to look for…</button>
      </div>

      <div className="filters">
        <label>Show
          <select value={item} onChange={(e) => setItem(e.target.value)}>
            <option value="">everything missing</option>
            {items.filter(([k]) => report.enabled.includes(k)).map(([k, l]) => <option key={k} value={k}>only {l.toLowerCase()}</option>)}
          </select>
        </label>
        <label>Family
          <select value={surname} onChange={(e) => setSurname(e.target.value)}>
            <option value={SURNAME_ANY}>all surnames</option>
            {surnames.map((s) => <option key={s} value={s}>{s}</option>)}
          </select>
        </label>
        <label title={PLACE_HELP}>Place
          <input value={place} onChange={(e) => setPlace(e.target.value)} placeholder="e.g. Boston, to plan a trip" title={PLACE_HELP} aria-describedby="place-help" />
          <span className="help-dot" aria-hidden="true"><Icon name="help" size="1.05em" /></span>
          <span id="place-help" className="sr-only">{PLACE_HELP}</span>
        </label>
      </div>

      {rows.length === 0 ? (
        <div className="empty">Nothing matches these filters.</div>
      ) : (
        <ul className="research-rows">
          {rows.map((r) => (
            <li key={r.person.id}>
              <button className="person-open" onClick={() => onOpenPerson(r.person.id)}>
                <Avatar sex={r.person.sex} name={fullName(r.person)} mediaId={r.person.profile_media_id} />
                <span className="who">
                  <span className="name">{fullName(r.person)}</span>
                  <span className="years">{lifeSpan(r.person)}{r.death_place ? ` · died ${r.death_place}` : r.birth_place ? ` · born ${r.birth_place}` : ""}</span>
                </span>
              </button>
              <span className="gaps">
                {r.gaps.map((g) => (
                  <button key={g.key} className="gap-fill" title={`Record the ${g.label.toLowerCase()}`} onClick={() => onOpenPerson(r.person.id, g)}>{g.label}</button>
                ))}
              </span>
            </li>
          ))}
        </ul>
      )}

      <Dialog open={settingsOpen} title="What should we look for?" onClose={() => setSettingsOpen(false)}
        footer={<><button className="btn" onClick={() => setSettingsOpen(false)}>Cancel</button><button className="btn primary" onClick={saveSettings}>Save</button></>}>
        <p className="muted">Ticked items count as “missing” when they are blank. Death and burial are only asked for people who have died.</p>
        <div className="checks">
          {items.map(([k, l]) => (
            <label key={k}>
              <input type="checkbox" checked={enabledDraft.includes(k)} onChange={(e) => setEnabledDraft(e.target.checked ? [...enabledDraft, k] : enabledDraft.filter((x) => x !== k))} />
              {l}
            </label>
          ))}
        </div>
      </Dialog>
    </div>
  );
}
