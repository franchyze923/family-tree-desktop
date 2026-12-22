import { useState } from "react";
import { open, save } from "@tauri-apps/plugin-dialog";
import { api, gedcom, GedcomPreview, ImportReport, TreeInfo } from "../lib/api";
import { Dialog } from "./ui";

const GED_FILTER = [{ name: "GEDCOM family file", extensions: ["ged", "GED", "gedcom"] }];

type Stage =
  | { name: "idle" }
  | { name: "confirm"; path: string; preview: GedcomPreview }
  | { name: "working"; path: string }
  | { name: "done"; report: ImportReport };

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
      setStage({ name: "done", report });
      onImported(tree ? current : null, report);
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

      <Dialog open={stage.name === "working"} title="Importing…" onClose={() => {}}>
        <p>Reading the file and adding everyone to the tree. Large files with many photos can take a minute or two.</p>
      </Dialog>

      <Dialog
        open={stage.name === "done"}
        title="Import finished"
        onClose={() => setStage({ name: "idle" })}
        footer={<button className="btn primary" onClick={() => setStage({ name: "idle" })}>Done</button>}
      >
        {stage.name === "done" && <ReportBody report={stage.report} />}
      </Dialog>
    </>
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
      {report.warnings.length > 0 && (
        <details className="warnings">
          <summary>{report.warnings.length} thing{report.warnings.length === 1 ? "" : "s"} to know about</summary>
          <ul>{report.warnings.map((w, i) => <li key={i}>{w}</li>)}</ul>
        </details>
      )}
    </div>
  );
}
