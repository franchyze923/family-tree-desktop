import { useCallback, useEffect, useRef, useState } from "react";
import { useToolbarFit } from "./lib/useToolbarFit";
import { api, UpdateInfo, AppInfo, AppSettings, errorText, TreeInfo } from "./lib/api";
import { Toast, ToastState } from "./components/ui";
import { Welcome } from "./screens/Welcome";
import { PeopleList } from "./screens/PeopleList";
import { PersonPage } from "./screens/PersonPage";
import { TreeView } from "./screens/TreeView";
import { FamilyView } from "./screens/FamilyView";
import { ResearchList } from "./screens/ResearchList";
import { SourcesList } from "./screens/SourcesList";
import { PrintSheet, PrintKind } from "./screens/PrintSheet";
import { Gap } from "./lib/api";
import { Guide } from "./components/Guide";
import { UpdateBanner } from "./components/UpdateBanner";
import { TreeLogo } from "./components/TreeLogo";
import { Icon } from "./components/Icons";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import { fileManager } from "./lib/platform";

type Screen = { name: "people" } | { name: "person"; id: number; gap?: Gap | null } | { name: "tree"; focusId: number | null } | { name: "family"; focusId: number } | { name: "research" } | { name: "sources" } | { name: "print"; kind: PrintKind; focusId: number; familyId: number | null };

export default function App() {
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [tree, setTree] = useState<TreeInfo | null>(null);
  const [screen, setScreen] = useState<Screen>({ name: "people" });
  const [history, setHistory] = useState<Screen[]>([]);
  const [guideOpen, setGuideOpen] = useState<false | "start" | "updates">(false);
  const [appInfo, setAppInfo] = useState<AppInfo | null>(null);
  const [lastFocus, setLastFocus] = useState<number | null>(null);
  const [toast, setToast] = useState<ToastState | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);
  const [update, setUpdate] = useState<UpdateInfo | null>(null);
  const toolbarRef = useRef<HTMLDivElement>(null);
  useToolbarFit(toolbarRef, [tree?.name, tree?.people_count, settings?.text_zoom, screen.name, history.length === 0]);

  const onError = useCallback((e: unknown) => setToast({ text: errorText(e), kind: "error" }), []);
  const notify = useCallback((text: string, action?: { label: string; run: () => void }) => setToast({ text, kind: "info", action }), []);

  useEffect(() => {
    api.appSettings().then(async (s) => {
      setSettings(s);
      document.documentElement.style.fontSize = `${18 * s.text_zoom}px`;
      const current = await api.currentTree();
      if (current) enter(current);
      else if (s.last_opened) {
        try { enter(await api.openTree(s.last_opened)); } catch { /* fall through to Welcome */ }
      }
    }).catch(onError);
    api.appInfo().then(setAppInfo).catch(() => {});
    // Offline or GitHub unreachable: say nothing. The check is only a courtesy.
    api.checkForUpdates().then((u) => u && setUpdate(u)).catch(() => {});
  }, [onError]);

  const zoom = async (delta: number) => {
    if (!settings) return;
    const s = await api.setTextZoom(Math.round((settings.text_zoom + delta) * 10) / 10);
    setSettings(s);
    document.documentElement.style.fontSize = `${18 * s.text_zoom}px`;
  };

  const go = (next: Screen) => { setHistory((h) => [...h, screen]); setScreen(next); };
  const back = () => { const prev = history[history.length - 1]; if (!prev) return; setHistory((h) => h.slice(0, -1)); setScreen(prev); };
  const openPerson = (id: number, gap?: Gap) => { setLastFocus(id); api.noteViewed(id).catch(() => {}); go({ name: "person", id, gap: gap ?? null }); };
  const showTree = (focusId: number | null) => {
    if (focusId != null) setLastFocus(focusId);
    go({ name: "tree", focusId: focusId ?? lastFocus });
  };

  const print = (kind: PrintKind, focusId: number, familyId: number | null = null) => go({ name: "print", kind, focusId, familyId });

  const showFamily = (focusId: number | null) => {
    const id = focusId ?? lastFocus ?? tree?.start_person ?? null;
    if (id == null) { go({ name: "people" }); return; }
    setLastFocus(id);
    go({ name: "family", focusId: id });
  };

  const refreshTree = useCallback(() => {
    setRefreshKey((k) => k + 1);
    api.currentTree().then((t) => t && setTree(t)).catch(() => {});
  }, []);

  /** A tree has just been opened: land on the family view of its start person, or the list when empty. */
  const enter = (t: TreeInfo) => {
    setTree(t);
    setHistory([]);
    if (t.start_person != null) { setLastFocus(t.start_person); setScreen({ name: "family", focusId: t.start_person }); }
    else setScreen({ name: "people" });
  };

  const opened = async (t: TreeInfo) => {
    enter(t);
    setSettings(await api.appSettings());
  };

  const closeTree = async () => {
    await api.closeTree();
    setTree(null);
    setSettings(await api.appSettings());
  };

  const backup = async () => {
    try { const p = await api.makeBackup(); setToast({ text: `Backup saved to ${p}`, kind: "info", action: { label: `Show in ${fileManager}`, run: () => revealItemInDir(p).catch(onError) } }); } catch (e) { onError(e); }
  };

  const personDeleted = (id: number, name: string) => {
    back();
    refreshTree();
    setToast({ text: `${name} was removed.`, kind: "info", action: { label: "Undo", run: () => api.restorePerson(id).then(refreshTree).catch(onError) } });
  };

  if (!settings) return null;

  return (
    <div className="app">
      {update && <UpdateBanner info={update} onDismiss={() => setUpdate(null)} onError={onError} />}
      {tree && (
        <div className="toolbar" ref={toolbarRef} data-density="0">
          <span className="brand"><TreeLogo size={34} /><span className="title">{tree.name}</span></span>
          <span className="muted count">{tree.people_count} {tree.people_count === 1 ? "person" : "people"}</span>
          <span className="spacer" />
          {/* Text is in .txt (and the optional tail in .label) so useToolbarFit can hide it step by step. */}
          <button className="btn back-btn" onClick={back} disabled={history.length === 0} aria-label="Back" title="Back to the previous screen"><Icon name="back" /><span className="txt label"> Back</span></button>
          <button className="btn" onClick={() => showFamily(tree.home_person ?? tree.start_person)} aria-current={screen.name === "family" && screen.focusId === (tree.home_person ?? tree.start_person)} disabled={tree.home_person == null && tree.start_person == null} aria-label="Home" title={tree.home_person != null ? "Home: the home person's family, where the tree opens" : "Home: the family the tree opens on. Choose a home person on someone's page to always land on them."}><Icon name="home" /><span className="txt"> Home</span></button>
          <button className="btn" onClick={() => { setHistory([]); setScreen({ name: "people" }); }} aria-current={screen.name === "people"} aria-label="List view" title="List view: everyone in the tree"><Icon name="people" /><span className="txt"> List<span className="label"> view</span></span></button>
          <button className="btn" onClick={() => showFamily(lastFocus ?? tree.home_person ?? tree.start_person)} aria-current={screen.name === "family"} disabled={lastFocus == null && tree.home_person == null && tree.start_person == null} aria-label="Family view" title="Family view: the current person with their spouse, parents and children"><Icon name="family" /><span className="txt"> Family<span className="label"> view</span></span></button>
          <button className="btn" onClick={() => showTree(screen.name === "person" ? screen.id : screen.name === "family" ? screen.focusId : null)} aria-current={screen.name === "tree"} aria-label="Tree view" title="Tree view: several generations around the current person"><Icon name="tree" /><span className="txt"> Tree<span className="label"> view</span></span></button>
          <button className="btn" onClick={() => go({ name: "research" })} aria-current={screen.name === "research"} aria-label="To find out" title="To find out: what is still missing for each person"><Icon name="search" /><span className="txt"> To find out</span></button>
          {/* The Sources screen (name: "sources") still exists; its toolbar button was dropped on 2026-12-24 because the family never used it. Add it back here if they ask. */}
          <button className="btn" onClick={backup} aria-label="Back up" title="Back up: save a dated copy of the tree file"><Icon name="backup" /><span className="txt label"> Back up</span></button>
          <button className="btn round" onClick={() => zoom(-0.1)} aria-label="Smaller text" title="Make everything smaller" disabled={settings.text_zoom <= 0.8}><Icon name="zoom-out" size="1.3em" /></button>
          <button className="btn round" onClick={() => zoom(0.1)} aria-label="Larger text" title="Make everything larger" disabled={settings.text_zoom >= 2}><Icon name="zoom-in" size="1.3em" /></button>
          <button className="btn round" onClick={() => setGuideOpen("start")} aria-label="Help" title="Help: how this program works"><Icon name="help" size="1.35em" /></button>
          <button className="btn" onClick={closeTree} aria-label="Close tree" title="Close this tree and go back to the start screen"><Icon name="close" /><span className="txt"> Close tree</span></button>
        </div>
      )}
      <Guide open={guideOpen !== false} startAt={guideOpen === "updates" ? "updates" : "start"} onClose={() => setGuideOpen(false)} onUpdateFound={setUpdate} notify={notify} />
      <div className="main">
        {!tree ? (
          <Welcome settings={settings} onOpened={opened} onError={onError} onUpdateFound={setUpdate} notify={notify} />
        ) : screen.name === "people" ? (
          <PeopleList refreshKey={refreshKey} treeName={tree.name} onOpenPerson={openPerson} onChanged={refreshTree} onError={onError} />
        ) : screen.name === "research" ? (
          <ResearchList key={refreshKey} onOpenPerson={openPerson} onError={onError} />
        ) : screen.name === "sources" ? (
          <SourcesList key={refreshKey} onOpenPerson={openPerson} onError={onError} notify={notify} />
        ) : screen.name === "print" ? (
          <PrintSheet key={`${screen.kind}-${screen.focusId}`} kind={screen.kind} focusId={screen.focusId} familyId={screen.familyId} treeName={tree.name} onBack={back} onError={onError} />
        ) : screen.name === "family" ? (
          <FamilyView
            focusId={screen.focusId}
            refreshKey={refreshKey}
            homeId={tree.home_person}
            onFocusChange={(id) => { setLastFocus(id); api.noteViewed(id).catch(() => {}); go({ name: "family", focusId: id }); }}
            onOpenPerson={openPerson}
            onShowTree={showTree}
            onPrint={print}
            onChanged={refreshTree}
            onError={onError}
          />
        ) : screen.name === "tree" ? (
          <TreeView
            focusId={screen.focusId}
            refreshKey={refreshKey}
            onFocusChange={(id) => { setLastFocus(id); setScreen({ name: "tree", focusId: id }); }}
            onShowFamily={showFamily}
            onPrint={(id) => print("pedigree", id)}
            onOpenPerson={openPerson}
            onError={onError}
          />
        ) : (
          <PersonPage key={screen.id} id={screen.id} startGap={screen.gap} onOpenPerson={openPerson} onShowTree={showTree} onShowFamily={showFamily} onPrint={(id) => print("family", id)} isHome={tree.home_person === screen.id} onSetHome={async (id) => { try { setTree(await api.setHomePerson(id)); notify(id == null ? "This tree no longer has a home person." : "This tree will now open on this person's family."); } catch (e) { onError(e); } }} onDeleted={personDeleted} onChanged={refreshTree} onError={onError} notify={notify} />
        )}
      </div>
      <Toast toast={toast} onDismiss={() => setToast(null)} />
      {appInfo && (
        <button className="version-tag" onClick={() => setGuideOpen("updates")} title="The version of Family Tree you are using. Click to check for a newer one.">
          Version {appInfo.version}
        </button>
      )}
    </div>
  );
}
