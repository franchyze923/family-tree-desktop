import { useState } from "react";
import { save } from "@tauri-apps/plugin-dialog";
import { api, ExportReport, gedcom } from "../lib/api";
import { Dialog } from "./ui";
import { Icon } from "./Icons";

const FILTER = [{ name: "GEDCOM family file", extensions: ["ged"] }];

type Stage = { name: "idle" } | { name: "confirm" } | { name: "working" } | { name: "done"; report: ExportReport };

/** Button plus dialogs that write the open tree as a .ged file other programs can read. */
export function GedcomExporter({ treeName, className, label, onError }: {
  treeName: string;
  className?: string;
  label?: string;
  onError: (e: unknown) => void;
}) {
  const [stage, setStage] = useState<Stage>({ name: "idle" });
  const [photos, setPhotos] = useState(true);

  const run = async () => {
    try {
      const dir = await api.defaultTreeDir();
      const path = await save({ title: "Save the family file as", defaultPath: `${dir}/${treeName}.ged`, filters: FILTER });
      if (!path) return;
      setStage({ name: "working" });
      const report = await gedcom.export(path, photos);
      setStage({ name: "done", report });
    } catch (e) { setStage({ name: "idle" }); onError(e); }
  };

  return (
    <>
      <button className={className ?? "btn"} onClick={() => setStage({ name: "confirm" })}><Icon name="export" /> {label ?? "Export…"}</button>

      <Dialog
        open={stage.name === "confirm"}
        title="Export to another program"
        onClose={() => setStage({ name: "idle" })}
        footer={<><button className="btn" onClick={() => setStage({ name: "idle" })}>Cancel</button><button className="btn primary" onClick={run}><Icon name="folder" /> Choose where to save…</button></>}
      >
        <p>This writes a <strong>.ged</strong> file: the standard family-tree file that Legacy, Family Tree Maker, Ancestry, FamilySearch, MyHeritage and most other programs can open. Everything comes along: people, dates, places, notes, sources and where each fact came from.</p>
        <p>Your own family file is not changed. Nothing is sent anywhere; it is only saved on this computer.</p>
        <label className="check-row">
          <input type="checkbox" checked={photos} onChange={(e) => setPhotos(e.target.checked)} />
          <span>Include photos. A .ged file cannot hold pictures, so they are copied into a folder next to it and the file points at them. Keep the folder with the file.</span>
        </label>
      </Dialog>

      <Dialog open={stage.name === "working"} title="Exporting…" onClose={() => {}}>
        <div className="import-progress"><p className="phase">Writing the file{photos ? " and copying photos" : ""}…</p><div className="bar indeterminate"><div className="fill" /></div></div>
      </Dialog>

      <Dialog
        open={stage.name === "done"}
        title="Export finished"
        onClose={() => setStage({ name: "idle" })}
        footer={<button className="btn primary" onClick={() => setStage({ name: "idle" })}>Done</button>}
      >
        {stage.name === "done" && (
          <div className="report export-report">
            <p>Saved to <span className="path">{stage.report.path}</span></p>
            <table className="facts"><tbody>
              <tr><th>People</th><td>{stage.report.people}</td></tr>
              <tr><th>Families</th><td>{stage.report.families}</td></tr>
              <tr><th>Facts</th><td>{stage.report.events}</td></tr>
              <tr><th>Notes</th><td>{stage.report.notes}</td></tr>
              <tr><th>Sources</th><td>{stage.report.sources} sources, cited {stage.report.citations} {stage.report.citations === 1 ? "time" : "times"}</td></tr>
              {stage.report.links > 0 && <tr><th>Web links</th><td>{stage.report.links}</td></tr>}
              <tr><th>Photos</th><td>{photos ? (stage.report.photos === 0 ? "none to copy" : <>{stage.report.photos} copied to <span className="path">{stage.report.media_folder}</span></>) : "left out"}</td></tr>
            </tbody></table>
            {photos && stage.report.photos > 0 && <p className="muted">When you move or send the .ged file, send the photo folder with it.</p>}
          </div>
        )}
      </Dialog>
    </>
  );
}
