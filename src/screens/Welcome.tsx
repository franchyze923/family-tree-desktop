import { useState } from "react";
import { open, save } from "@tauri-apps/plugin-dialog";
import { api, AppSettings, TreeInfo } from "../lib/api";
import { TreeLogo } from "../components/TreeLogo";
import { GedcomImporter } from "../components/GedcomImporter";
import { Guide, guideSeen } from "../components/Guide";

const FILTER = [{ name: "Family Tree", extensions: ["ftree"] }];

export function Welcome({ settings, onOpened, onError }: {
  settings: AppSettings;
  onOpened: (t: TreeInfo) => void;
  onError: (e: unknown) => void;
}) {
  const [guideOpen, setGuideOpen] = useState(() => !guideSeen());
  const createNew = async () => {
    try {
      const dir = await api.defaultTreeDir();
      const path = await save({ title: "Name your family tree", defaultPath: `${dir}/Our Family.ftree`, filters: FILTER });
      if (!path) return;
      onOpened(await api.newTree(path));
    } catch (e) { onError(e); }
  };

  const openExisting = async () => {
    try {
      const dir = await api.defaultTreeDir();
      const path = await open({ title: "Open a family tree", defaultPath: dir, multiple: false, directory: false, filters: FILTER });
      if (!path) return;
      onOpened(await api.openTree(path));
    } catch (e) { onError(e); }
  };

  const openRecent = async (path: string) => {
    try { onOpened(await api.openTree(path)); } catch (e) { onError(e); }
  };

  return (
    <div className="content">
      <div className="welcome">
        <div className="hero">
          <TreeLogo size={120} />
          <div>
            <h1>Family Tree</h1>
            <p className="lead">Everything you enter is saved automatically into one family file. There is no Save button.</p>
            <button className="btn link" onClick={() => setGuideOpen(true)}>How does this work?</button>
          </div>
        </div>
        <div className="actions">
          <button className="btn primary big" onClick={createNew}><span className="icon">＋</span> Start a new family tree</button>
          <button className="btn big" onClick={openExisting}><span className="icon">📂</span> Open a family tree…</button>
        </div>
        <div className="actions">
          <GedcomImporter
            mode="new"
            className="btn"
            label="Import from another program (.ged file)…"
            onImported={(tree) => { if (tree) onOpened(tree); }}
            onError={onError}
          />
        </div>
        <Guide open={guideOpen} onClose={() => setGuideOpen(false)} />
        {settings.recent_files.length > 0 && (
          <div className="recent">
            <h2>Recently opened</h2>
            {settings.recent_files.map((f) => (
              <button key={f} onClick={() => openRecent(f)}>
                <span>{f.split("/").pop()?.replace(/\.ftree$/, "")}</span>
                <span className="path">{f}</span>
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
