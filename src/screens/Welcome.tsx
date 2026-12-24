import type { UpdateInfo } from "../lib/api";
import { useEffect, useState } from "react";
import { open, save } from "@tauri-apps/plugin-dialog";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import { fileManager } from "../lib/platform";
import { api, AppSettings, RecentTree, TreeInfo } from "../lib/api";
import { Icon } from "../components/Icons";
import { TreeLogo } from "../components/TreeLogo";
import { GedcomImporter } from "../components/GedcomImporter";
import { Guide, guideSeen } from "../components/Guide";

const FILTER = [{ name: "Family Tree", extensions: ["ftree"] }];

export function Welcome({ settings, onOpened, onError, onUpdateFound, notify }: {
  settings: AppSettings;
  onOpened: (t: TreeInfo) => void;
  onError: (e: unknown) => void; onUpdateFound: (u: UpdateInfo) => void; notify: (text: string) => void }) {
  const [guideOpen, setGuideOpen] = useState(() => !guideSeen());
  const [recent, setRecent] = useState<RecentTree[]>([]);
  useEffect(() => { api.recentTrees().then(setRecent).catch(() => setRecent([])); }, [settings.recent_files]);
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
          <button className="btn primary big" onClick={createNew}><Icon name="plus" /> Start a new family tree</button>
          <button className="btn big" onClick={openExisting}><Icon name="folder" /> Open a family tree…</button>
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
        <Guide open={guideOpen} onClose={() => setGuideOpen(false)} onUpdateFound={onUpdateFound} notify={notify} />
        {recent.length > 0 && (
          <div className="recent">
            <h2>Recently opened</h2>
            <div className="recent-cards">
              {recent.map((r) => (
                <div key={r.path} className="recent-item">
                  <button className={`recent-card ${r.exists ? "" : "missing"}`} onClick={() => openRecent(r.path)} title={r.path}>
                    <TreeLogo size={44} />
                    <span className="card-text">
                      <span className="card-name">{r.name}</span>
                      <span className="card-meta">{cardMeta(r)}</span>
                      <span className="path">{folderOf(r.path)}</span>
                    </span>
                  </button>
                  <button className="btn link reveal" disabled={!r.exists} onClick={() => revealItemInDir(r.path).catch(onError)} title={r.exists ? `Open the folder that holds this file, with the file selected` : "The file is not where it was, so there is nothing to show"}>
                    <Icon name="folder" size="1em" /> Show in {fileManager}
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

function folderOf(path: string): string {
  const parts = path.split(/[\\/]/);
  parts.pop();
  const home = parts.indexOf("Users") >= 0 ? parts.indexOf("Users") + 2 : 0;
  return parts.slice(home).join(" › ") || path;
}

function cardMeta(r: RecentTree): string {
  if (!r.exists) return "Can't find this file any more";
  const bits: string[] = [];
  if (r.people_count != null) bits.push(r.people_count === 1 ? "1 person" : `${r.people_count.toLocaleString()} people`);
  if (r.modified_secs != null) bits.push(`changed ${whenText(r.modified_secs)}`);
  return bits.join(" · ");
}

function whenText(secs: number): string {
  const d = new Date(secs * 1000);
  const now = new Date();
  const startOf = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const days = Math.round((startOf(now) - startOf(d)) / 86400000);
  if (days <= 0) return "today";
  if (days === 1) return "yesterday";
  if (days < 7) return `${days} days ago`;
  return d.toLocaleDateString(undefined, { day: "numeric", month: "long", year: d.getFullYear() === now.getFullYear() ? undefined : "numeric" });
}