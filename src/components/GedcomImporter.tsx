import { useEffect, useState } from "react";
import { open, save } from "@tauri-apps/plugin-dialog";
import { listen } from "@tauri-apps/api/event";
import { api, gedcom, GedcomPreview, ImportProgress, ImportReport, PhotoOutcome, TreeInfo } from "../lib/api";
import { Dialog } from "./ui";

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
    if (stage.name === "done" && stage.tree) onImported(stage.tree, stage.report);
    setStage({ name: "idle" });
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
                  <button className="btn" onClick={chooseMediaDir}>📁 Choose photo folder…</button>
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

      <ReportDialog open={stage.name === "done"} title="Import finished" report={stage.name === "done" ? stage.report : null} onClose={finish} onError={onError} />
    </>
  );
}

/** The import report, shown right after an import and again from "Last import report". */
export function ReportDialog({ open, title, report, onClose, onError }: {
  open: boolean;
  title: string;
  report: ImportReport | null;
  onClose: () => void;
  onError: (e: unknown) => void;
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
    `Photos added: ${r.photos_added}`, `Photos not added: ${r.photos_missing}`,
    "",
  ];
  if (r.photos_not_found.length) {
    lines.push(`PHOTOS NOT ADDED (${r.photos_not_found.length})`, "");
    for (const p of r.photos_not_found) lines.push(`${p.person}\t${p.file}\t${p.reason}`);
    lines.push("");
  }
  if (r.photos_found.length) {
    lines.push(`PHOTOS ADDED (${r.photos_found.length})`, "");
    for (const p of r.photos_found) lines.push(`${p.person}\t${p.file}`);
    lines.push("");
  }
  if (r.warnings.length) {
    lines.push("OTHER NOTES", "", ...r.warnings);
  }
  return lines.join("\n");
}

function PhotoList({ title, items, showReason }: { title: string; items: PhotoOutcome[]; showReason?: boolean }) {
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
            <ul>{list.map((p, i) => <li key={i}>{p.file.split(/[\\/]/).pop()}{showReason && p.reason !== "not found" ? ` (${p.reason})` : ""}</li>)}</ul>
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
          <tr><th>Photos</th><td>{report.photos_added} added{report.photos_missing ? `, ${report.photos_missing} could not be found` : ""}</td></tr>
          {report.sources_skipped > 0 && <tr><th>Sources</th><td>{report.sources_skipped} skipped (not supported yet)</td></tr>}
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
