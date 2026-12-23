import { useEffect, useState } from "react";
import { open, save } from "@tauri-apps/plugin-dialog";
import { listen } from "@tauri-apps/api/event";
import { api, gedcom, GedcomPreview, ImportProgress, ImportReport, PhotoOutcome, PhotoSearchReport, TreeInfo } from "../lib/api";
import { Dialog } from "./ui";
import { Icon } from "./Icons";

const GED_FILTER = [{ name: "GEDCOM family file", extensions: ["ged", "GED", "gedcom"] }];

type Stage =
  | { name: "idle" }
  | { name: "confirm"; path: string; preview: GedcomPreview }
  | { name: "working"; path: string }
  | { name: "done"; report: ImportReport; tree: TreeInfo | null };

/**
 * Button plus dialogs for importing a .ged file.
 * mode "new": asks where to save a brand-new tree, creates it, imports into it.
 * mode "into": imports into the tree that is already open.
 */
export function GedcomImporter({ mode, className, label, peopleCount, onImported, onError }: {
  mode: "new" | "into";
  className?: string;
  label?: string;
  peopleCount?: number;
  onImported: (tree: TreeInfo | null, report: ImportReport) => void;
  onError: (e: unknown) => void;
}) {
  const [stage, setStage] = useState<Stage>({ name: "idle" });
  const [mediaDir, setMediaDir] = useState<string | null>(null);
  const [progress, setProgress] = useState<ImportProgress | null>(null);
  const [matched, setMatched] = useState<number | null>(null);
  const [stopping, setStopping] = useState<"cancel" | "skip_photos" | null>(null);

  useEffect(() => {
    if (stage.name !== "working") return;
    setProgress(null); setMatched(null); setStopping(null);
    let active = true;
    const un = listen<ImportProgress>("import-progress", (e) => {
      if (!active) return;
      setProgress(e.payload);
      if (e.payload.matched != null) setMatched(e.payload.matched);
    });
    return () => { active = false; un.then((f) => f()); };
  }, [stage.name]);

  const finish = () => {
    // For an existing tree this is a second call (the first kept the list fresh behind the
    // dialog); it refreshes again in case the photo search added pictures.
    if (stage.name === "done") onImported(stage.tree, stage.report);
    setStage({ name: "idle" });
  };
  const [finderOpen, setFinderOpen] = useState(false);
  const finderStart = () => setFinderOpen(true);
  const finderDone = async () => {
    // Back to the import report, refreshed with whatever the search found.
    try {
      const updated = await gedcom.lastReport();
      setStage((st) => (st.name === "done" && updated ? { ...st, report: updated } : st));
    } catch { /* keep the report we have */ }
    setFinderOpen(false);
  };

  const stop = async (action: "cancel" | "skip_photos") => {
    setStopping(action);
    try { await gedcom.control(action); } catch (e) { onError(e); }
  };

  const chooseMediaDir = async () => {
    try {
      const picked = await open({ title: "Choose the folder that holds the photos", directory: true, multiple: false });
      if (picked) setMediaDir(Array.isArray(picked) ? picked[0] : picked);
    } catch (e) { onError(e); }
  };

  const start = async () => {
    try {
      const picked = await open({ title: "Choose the GEDCOM file to import", multiple: false, directory: false, filters: GED_FILTER });
      if (!picked) return;
      const path = Array.isArray(picked) ? picked[0] : picked;
      const preview = await gedcom.preview(path);
      setMediaDir(null);
      setStage({ name: "confirm", path, preview });
    } catch (e) { onError(e); }
  };

  const run = async () => {
    if (stage.name !== "confirm") return;
    const { path, preview } = stage;
    try {
      let tree: TreeInfo | null = null;
      if (mode === "new") {
        const dir = await api.defaultTreeDir();
        const base = preview.file_name.replace(/\.(ged|gedcom)$/i, "") || "Imported Family";
        const dest = await save({ title: "Where should the new family tree be saved?", defaultPath: `${dir}/${base}.ftree`, filters: [{ name: "Family Tree", extensions: ["ftree"] }] });
        if (!dest) return;
        tree = await api.newTree(dest);
      }
      setStage({ name: "working", path });
      const report = await gedcom.import(path, mediaDir);
      const current = await api.currentTree();
      // Show the report first. For a brand-new tree the screen changes when we hand the
      // tree over, which would unmount this dialog, so that waits for "Done".
      setStage({ name: "done", report, tree: tree ? current : null });
      if (!tree) onImported(null, report);
    } catch (e) {
      setStage({ name: "idle" });
      onError(e);
    }
  };

  return (
    <>
      <button className={className ?? "btn"} onClick={start}>{label ?? "Import a GEDCOM file…"}</button>

      <Dialog
        open={stage.name === "confirm"}
        title="Import this family file?"
        onClose={() => setStage({ name: "idle" })}
        footer={
          <>
            <button className="btn" onClick={() => setStage({ name: "idle" })}>Cancel</button>
            <button className="btn primary" onClick={run}>{mode === "new" ? "Choose where to save, then import" : "Import"}</button>
          </>
        }
      >
        {stage.name === "confirm" && (
          <>
            <p><strong>{stage.preview.file_name}</strong> contains {stage.preview.people} people and {stage.preview.families} families{stage.preview.photos ? `, with ${stage.preview.photos} photo references` : ""}.</p>
            {stage.preview.photos > 0 && (
              <div className="media-pick">
                <p><strong>Where are the photos?</strong> The file points at {stage.preview.photos} pictures. If that folder (or a copy of it) is on this computer or a connected drive, choose it and the photos are matched by name and stored inside the tree.</p>
                <div className="media-pick-row">
                  <button className="btn" onClick={chooseMediaDir}><Icon name="folder" /> Choose photo folder…</button>
                  <span className="muted path">{mediaDir ?? "No folder chosen: photos will be skipped and you can add them later."}</span>
                  {mediaDir && <button className="btn link" onClick={() => setMediaDir(null)}>Clear</button>}
                </div>
              </div>
            )}
            {mode === "into" ? (
              <p>Everyone in it will be <strong>added</strong> to this tree, which already has {peopleCount ?? 0} people. If some of them are already here, they will appear twice. A backup is taken first.</p>
            ) : (
              <p>A new family tree file will be created from it. Your other trees are not changed.</p>
            )}
          </>
        )}
      </Dialog>

      <Dialog
        open={stage.name === "working"}
        title="Importing…"
        onClose={() => {}}
        footer={
          <>
            <button className="btn danger left" disabled={stopping !== null} onClick={() => stop("cancel")}>{stopping === "cancel" ? "Stopping…" : "Cancel import"}</button>
            {progress && (progress.phase === "indexing" || progress.phase === "photos" || progress.phase === "matching") && (
              <button className="btn" disabled={stopping !== null} onClick={() => stop("skip_photos")}>{stopping === "skip_photos" ? "Finishing…" : "Skip the photos"}</button>
            )}
          </>
        }
      >
        <ProgressBody progress={progress} matched={matched} mediaDir={mediaDir} />
      </Dialog>

      <ReportDialog open={stage.name === "done" && !finderOpen} title="Import finished" report={stage.name === "done" ? stage.report : null} onClose={finish} onError={onError} onLookElsewhere={finderStart} />
      <MissingPhotoFinder open={finderOpen} onClose={finderDone} onError={onError} />
    </>
  );
}

/**
 * "Look in another folder" flow for photos that imports could not find. Can be run
 * any number of times; each run only looks for what is still missing.
 */
export function MissingPhotoFinder({ open: openNow, onClose, onError }: {
  open: boolean;
  onClose: (changed: boolean) => void;
  onError: (e: unknown) => void;
}) {
  type FStage = { name: "pick" } | { name: "working"; folder: string } | { name: "result"; report: PhotoSearchReport };
  const [stage, setStage] = useState<FStage>({ name: "pick" });
  const [count, setCount] = useState<number | null>(null);
  const [progress, setProgress] = useState<ImportProgress | null>(null);
  const [changed, setChanged] = useState(false);
  const [confirmGiveUp, setConfirmGiveUp] = useState(false);

  useEffect(() => {
    if (!openNow) return;
    setStage({ name: "pick" }); setChanged(false); setProgress(null);
    gedcom.missingCount().then(setCount).catch(() => setCount(null));
  }, [openNow]);

  useEffect(() => {
    if (stage.name !== "working") return;
    setProgress(null);
    let active = true;
    const un = listen<ImportProgress>("import-progress", (e) => { if (active) setProgress(e.payload); });
    return () => { active = false; un.then((f) => f()); };
  }, [stage.name]);

  const chooseAndRun = async () => {
    try {
      const picked = await open({ title: "Choose a folder to look in", directory: true, multiple: false });
      if (!picked) return;
      const folder = Array.isArray(picked) ? picked[0] : picked;
      setStage({ name: "working", folder });
      const report = await gedcom.findMissing(folder);
      if (report.found.length) setChanged(true);
      setStage({ name: "result", report });
    } catch (e) { setStage({ name: "pick" }); onError(e); }
  };

  const giveUp = async () => {
    try { await gedcom.giveUpMissing(); setConfirmGiveUp(false); onClose(changed); } catch (e) { onError(e); }
  };

  const close = () => onClose(changed);

  return (
    <>
      <Dialog open={openNow && stage.name === "pick"} title="Look for the missing photos" onClose={close}
        footer={
          <>
            {count != null && count > 0 && <button className="btn left" onClick={() => setConfirmGiveUp(true)}>Stop looking for these</button>}
            <button className="btn" onClick={close}>Cancel</button>
            <button className="btn primary" onClick={chooseAndRun} disabled={count === 0}><Icon name="folder" /> Choose a folder to look in…</button>
          </>
        }>
        {count === 0 ? <p>No photos are missing. Everything referenced has been found or given up on.</p> : (
          <>
            <p>{count == null ? "Some" : count} photo{count === 1 ? " is" : "s are"} still missing. Choose a folder and every file under it is checked by name. You can try as many folders as you like; each try only looks for what is still missing.</p>
            <p className="muted">Tips: a copy of the old “Media” folder, an external drive, or a shared network folder. Choosing a folder close to the photos is much faster than the top of a drive.</p>
          </>
        )}
      </Dialog>

      <Dialog open={openNow && stage.name === "working"} title="Looking for photos…" onClose={() => {}}
        footer={<button className="btn danger left" onClick={() => gedcom.control("cancel").catch(onError)}>Cancel</button>}>
        <ProgressBody progress={progress} matched={progress?.matched ?? null} mediaDir={stage.name === "working" ? stage.folder : null} />
      </Dialog>

      <Dialog open={openNow && stage.name === "result"} title="Search finished" onClose={close}
        footer={
          <>
            {stage.name === "result" && stage.report.remaining > 0 && <button className="btn" onClick={() => setStage({ name: "pick" })}><Icon name="folder" /> Try another folder…</button>}
            <button className="btn primary" onClick={close}>Done</button>
          </>
        }>
        {stage.name === "result" && (
          <div className="report">
            <p>
              <strong>{stage.report.found.length}</strong> photo{stage.report.found.length === 1 ? "" : "s"} found in <span className="path">{stage.report.folder}</span>.
              {stage.report.remaining > 0 ? ` ${stage.report.remaining} still missing.` : " Nothing is missing any more."}
            </p>
            <PhotoList title={`${stage.report.found.length} found and added`} items={stage.report.found} />
            <PhotoList title={`${stage.report.not_found.length} still not found`} items={stage.report.not_found} showReason />
          </div>
        )}
      </Dialog>

      <Dialog open={confirmGiveUp} title="Stop looking for these photos?" onClose={() => setConfirmGiveUp(false)}
        footer={<><button className="btn" onClick={() => setConfirmGiveUp(false)}>Keep looking</button><button className="btn danger" onClick={giveUp}>Stop looking</button></>}>
        <p>The {count} missing photo{count === 1 ? "" : "s"} will no longer be counted or searched for. The people stay, and you can still add photos to them by hand.</p>
      </Dialog>
    </>
  );
}

/** Button for the People list: "N photos missing · Look for them…". */
export function MissingPhotosButton({ refreshKey, onChanged, onError }: { refreshKey?: number; onChanged: () => void; onError: (e: unknown) => void }) {
  const [count, setCount] = useState(0);
  const [open, setOpen] = useState(false);
  const reload = () => gedcom.missingCount().then(setCount).catch(() => setCount(0));
  useEffect(() => { reload(); }, [refreshKey]); // eslint-disable-line react-hooks/exhaustive-deps
  if (count === 0) return null;
  return (
    <>
      <button className="btn link" onClick={() => setOpen(true)}>{count} photo{count === 1 ? "" : "s"} missing · Look for them…</button>
      <MissingPhotoFinder open={open} onClose={(changed) => { setOpen(false); reload(); if (changed) onChanged(); }} onError={onError} />
    </>
  );
}

/** The import report, shown right after an import and again from "Last import report". */
export function ReportDialog({ open, title, report, onClose, onError, onLookElsewhere }: {
  open: boolean;
  title: string;
  report: ImportReport | null;
  onClose: () => void;
  onError: (e: unknown) => void;
  /** Offered when photos are missing: start a search in another folder. */
  onLookElsewhere?: () => void;
}) {
  const saveReport = async (r: ImportReport) => {
    try {
      const dir = await api.defaultTreeDir();
      const dest = await save({ title: "Save the import report", defaultPath: `${dir}/Import report.txt`, filters: [{ name: "Text", extensions: ["txt"] }] });
      if (!dest) return;
      await gedcom.saveText(dest, reportText(r));
    } catch (e) { onError(e); }
  };
  return (
    <Dialog
      open={open}
      title={title}
      onClose={onClose}
      footer={
        <>
          {report && (report.photos_found.length > 0 || report.photos_not_found.length > 0) && (
            <button className="btn left" onClick={() => saveReport(report)}>Save this report…</button>
          )}
          {report && report.photos_not_found.length > 0 && onLookElsewhere && (
            <button className="btn" onClick={onLookElsewhere}><Icon name="folder" /> Look for the missing photos in another folder…</button>
          )}
          <button className="btn primary" onClick={onClose}>Done</button>
        </>
      }
    >
      {report && <ReportBody report={report} />}
    </Dialog>
  );
}

/** Button that opens the stored report of the last import into this tree, if there is one. */
export function LastImportReport({ onError, refreshKey }: { onError: (e: unknown) => void; refreshKey?: number }) {
  const [report, setReport] = useState<ImportReport | null>(null);
  const [open, setOpen] = useState(false);
  useEffect(() => { gedcom.lastReport().then(setReport).catch(() => setReport(null)); }, [refreshKey]);
  if (!report) return null;
  const when = report.when ? new Date(report.when).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }) : "";
  return (
    <>
      <button className="btn link" onClick={() => setOpen(true)}>Last import report</button>
      <ReportDialog open={open} title={`Import of ${report.file_name || "family file"}${when ? ` · ${when}` : ""}`} report={report} onClose={() => setOpen(false)} onError={onError} />
    </>
  );
}

const PHASE_TITLES: Record<ImportProgress["phase"], string> = {
  indexing: "Step 1 of 4 · Looking through the photo folder",
  people: "Step 2 of 4 · Adding people",
  families: "Step 3 of 4 · Linking families",
  matching: "Step 4 of 4 · Adding photos",
  photos: "Step 4 of 4 · Adding photos",
  finishing: "Saving",
};

function ProgressBody({ progress, matched, mediaDir }: { progress: ImportProgress | null; matched: number | null; mediaDir: string | null }) {
  if (!progress) return <p>Starting… reading the file.</p>;
  const pct = progress.total > 0 && progress.phase !== "indexing" ? Math.round((progress.done / progress.total) * 100) : null;
  return (
    <div className="import-progress" aria-live="polite">
      <p className="phase"><strong>{PHASE_TITLES[progress.phase]}</strong></p>
      {pct !== null ? (
        <div className="bar" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}><div className="fill" style={{ width: `${pct}%` }} /></div>
      ) : (
        <div className="bar indeterminate"><div className="fill" /></div>
      )}
      <p className="detail">{progress.detail}</p>
      {progress.recent.length > 0 && (
        <div className="recent" aria-label="Most recent photos found">
          <div className="muted">{progress.phase === "indexing" ? "Just spotted:" : "Just added:"}</div>
          <ul>{[...progress.recent].reverse().map((r, i) => <li key={`${r}-${i}`} className={i === 0 ? "newest" : ""}>{r}</li>)}</ul>
        </div>
      )}
      {progress.phase === "indexing" && mediaDir && (
        <p className="muted">Network folders can take a while: every folder is one trip to the drive. Nothing is hung as long as the counts keep changing. “Skip the photos” finishes the import without them.</p>
      )}
      {matched != null && matched === 0 && (
        <p className="warn">None of the photos were found in that folder, so they will be skipped. Everyone and their facts still come in. You can import again into a new tree later with a different folder.</p>
      )}
      {matched != null && matched > 0 && progress.total > 0 && matched < progress.total && (
        <p className="muted">{progress.total - matched} photo{progress.total - matched === 1 ? "" : "s"} were not in that folder and will be reported at the end.</p>
      )}
    </div>
  );
}

function reportText(r: ImportReport): string {
  const lines: string[] = [
    `Import report — ${r.file_name || "family file"} — ${r.when ? new Date(r.when).toLocaleString() : new Date().toLocaleString()}`,
    "",
    `People: ${r.people}`, `Families: ${r.families}`, `Facts and dates: ${r.events}`, `Notes: ${r.notes}`,
    `Photos added: ${r.photos_added}${r.photos_deduplicated ? ` (${r.photos_deduplicated} were duplicates of pictures already stored)` : ""}`, `Photos not added: ${r.photos_missing}`,
    "",
  ];
  if (r.photos_not_found.length) {
    lines.push(`PHOTOS NOT ADDED (${r.photos_not_found.length})`, "");
    for (const p of r.photos_not_found) lines.push(`${p.person}\t${p.file}\t${p.reason}`);
    lines.push("");
  }
  if (r.photos_found.length) {
    lines.push(`PHOTOS ADDED (${r.photos_found.length})`, "");
    for (const p of r.photos_found) lines.push(`${p.person}\t${p.file}${p.reason ? `\t${p.reason}` : ""}`);
    lines.push("");
  }
  if (r.links) {
    lines.push(`Web links (Find a Grave, FamilySearch and the like): ${r.links}`, "");
  }
  if (r.sources || r.citations) {
    lines.push(`Sources: ${r.sources} source(s) and ${r.citations} citation(s) (where facts came from) imported.`, "");
  } else if (r.sources_skipped) {
    lines.push(`Sources (where facts came from): ${r.sources_skipped} record(s) not imported (this import ran before sources were supported).`, "");
  }
  if (r.warnings.length) {
    lines.push("OTHER NOTES", "", ...r.warnings);
  }
  return lines.join("\n");
}

function PhotoList({ title, items }: { title: string; items: PhotoOutcome[]; showReason?: boolean }) {
  if (items.length === 0) return null;
  const byPerson = new Map<string, PhotoOutcome[]>();
  for (const p of items) byPerson.set(p.person, [...(byPerson.get(p.person) ?? []), p]);
  return (
    <details className="warnings photo-list">
      <summary>{title}</summary>
      <ul>
        {[...byPerson.entries()].map(([person, list]) => (
          <li key={person}>
            <strong>{person}</strong>
            <ul>{list.map((p, i) => <li key={i}>{p.file.split(/[\\/]/).pop()}{p.reason && p.reason !== "not found" ? <span className="muted"> — {p.reason}</span> : ""}</li>)}</ul>
          </li>
        ))}
      </ul>
    </details>
  );
}

function ReportBody({ report }: { report: ImportReport }) {
  return (
    <div className="report">
      <table className="facts">
        <tbody>
          <tr><th>People</th><td>{report.people}</td></tr>
          <tr><th>Families</th><td>{report.families}</td></tr>
          <tr><th>Facts and dates</th><td>{report.events}</td></tr>
          <tr><th>Notes</th><td>{report.notes}</td></tr>
          <tr><th>Photos</th><td>
            {report.photos_added} added{report.photos_missing ? `, ${report.photos_missing} could not be found` : ""}
            {report.photos_deduplicated > 0 && <div className="muted">{report.photos_deduplicated} of those were the same picture as one already in the tree, so they were linked rather than stored again.</div>}
          </td></tr>
          {(report.sources > 0 || report.citations > 0) && <tr><th>Sources</th><td>{report.sources} source{report.sources === 1 ? "" : "s"}, cited {report.citations} {report.citations === 1 ? "time" : "times"}<div className="muted">Where facts came from. Shown under each fact on a person's page and on the Sources screen.</div></td></tr>}
          {report.links > 0 && <tr><th>Web links</th><td>{report.links}<div className="muted">Find a Grave memorials, FamilySearch profiles and other pages, shown under the name on each person's page.</div></td></tr>}
          {report.sources === 0 && report.citations === 0 && report.sources_skipped > 0 && <tr><th>Sources</th><td>{report.sources_skipped} source record{report.sources_skipped === 1 ? "" : "s"} not imported<div className="muted">This import ran before the app could read sources. Import the file again to bring them in.</div></td></tr>}
        </tbody>
      </table>
      <PhotoList title={`${report.photos_not_found.length} photo${report.photos_not_found.length === 1 ? "" : "s"} not added — who they belong to`} items={report.photos_not_found} showReason />
      <PhotoList title={`${report.photos_found.length} photo${report.photos_found.length === 1 ? "" : "s"} added`} items={report.photos_found} />
      {report.photos_not_found.length > 0 && <p className="muted">People whose photos were not found are also on the “To find out” list under Photo.</p>}
      {report.warnings.length > 0 && (
        <details className="warnings">
          <summary>{report.warnings.length} thing{report.warnings.length === 1 ? "" : "s"} to know about</summary>
          <ul>{report.warnings.map((w, i) => <li key={i}>{w}</li>)}</ul>
        </details>
      )}
    </div>
  );
}
