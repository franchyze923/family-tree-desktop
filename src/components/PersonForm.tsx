import { useEffect, useState } from "react";
import { api, NewPerson, Sex } from "../lib/api";

/** Live hint under a date field: what we understood, or a gentle warning. */
export function DateHint({ text }: { text: string }) {
  const [hint, setHint] = useState<{ ok: boolean; text: string }>({ ok: true, text: "" });
  useEffect(() => {
    let live = true;
    if (!text.trim()) { setHint({ ok: true, text: "" }); return; }
    const t = setTimeout(() => {
      api.previewDate(text).then((d) => {
        if (!live) return;
        if (d.qualifier === "unknown") setHint({ ok: false, text: "Kept as typed, but not understood as a date. Try \"12 Mar 1890\", \"Mar 1890\", \"1890\" or \"about 1890\"." });
        else setHint({ ok: true, text: `Understood as: ${d.display}` });
      }).catch(() => {});
    }, 250);
    return () => { live = false; clearTimeout(t); };
  }, [text]);
  return <div className={`hint ${hint.ok ? "" : "bad"}`}>{hint.text}</div>;
}

export function PersonForm({ value, onChange, autoFocus }: { value: NewPerson; onChange: (v: NewPerson) => void; autoFocus?: boolean }) {
  const set = <K extends keyof NewPerson>(k: K, v: NewPerson[K]) => onChange({ ...value, [k]: v });
  return (
    <div className="form">
      <div className="field">
        <label htmlFor="given">First and middle names</label>
        <input id="given" autoFocus={autoFocus} value={value.given_names} onChange={(e) => set("given_names", e.target.value)} />
      </div>
      <div className="field">
        <label htmlFor="surname">Last name</label>
        <input id="surname" value={value.surname} onChange={(e) => set("surname", e.target.value)} />
      </div>
      <div className="field">
        <label htmlFor="maiden">Maiden name <span className="muted">(if different)</span></label>
        <input id="maiden" value={value.maiden_name} onChange={(e) => set("maiden_name", e.target.value)} />
      </div>
      <div className="field">
        <label htmlFor="nick">Nickname</label>
        <input id="nick" value={value.nickname} onChange={(e) => set("nickname", e.target.value)} />
      </div>
      <div className="field">
        <label htmlFor="title">Title <span className="muted">(Dr, Rev, Capt…)</span></label>
        <input id="title" value={value.title} onChange={(e) => set("title", e.target.value)} />
      </div>
      <div className="field">
        <label>Sex</label>
        <div className="radio-row" role="radiogroup">
          {(["male", "female", "unknown"] as Sex[]).map((s) => (
            <label key={s}>
              <input type="radio" name="sex" checked={value.sex === s} onChange={() => set("sex", s)} />
              {s === "unknown" ? "Not sure" : s[0].toUpperCase() + s.slice(1)}
            </label>
          ))}
        </div>
      </div>
      <div className="field">
        <label>Living?</label>
        <div className="radio-row" role="radiogroup">
          <label><input type="radio" name="living" checked={value.is_living} onChange={() => set("is_living", true)} /> Living</label>
          <label><input type="radio" name="living" checked={!value.is_living} onChange={() => set("is_living", false)} /> Deceased</label>
        </div>
      </div>
      <div className="field">
        <label htmlFor="bdate">Date of birth</label>
        <input id="bdate" placeholder="e.g. 12 Mar 1890, Mar 1890, about 1890" value={value.birth_date} onChange={(e) => set("birth_date", e.target.value)} />
        <DateHint text={value.birth_date} />
      </div>
      <div className="field">
        <label htmlFor="bplace">Place of birth</label>
        <input id="bplace" value={value.birth_place} onChange={(e) => set("birth_place", e.target.value)} />
      </div>
      {!value.is_living && (
        <>
          <div className="field">
            <label htmlFor="ddate">Date of death</label>
            <input id="ddate" value={value.death_date} onChange={(e) => set("death_date", e.target.value)} />
            <DateHint text={value.death_date} />
          </div>
          <div className="field">
            <label htmlFor="dplace">Place of death</label>
            <input id="dplace" value={value.death_place} onChange={(e) => set("death_place", e.target.value)} />
          </div>
        </>
      )}
    </div>
  );
}
