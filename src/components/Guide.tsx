import { useEffect, useState } from "react";
import { Dialog } from "./ui";
import { UpdateInfo } from "../lib/api";
import { UpdateSettings } from "./UpdateSettings";

const SEEN_KEY = "familytree.guide.seen";

export function guideSeen(): boolean {
  try { return localStorage.getItem(SEEN_KEY) === "1"; } catch { return false; }
}
function markSeen() {
  try { localStorage.setItem(SEEN_KEY, "1"); } catch { /* private mode or similar */ }
}

type Page = { title: string; body: React.ReactNode | ((ctx: GuideContext) => React.ReactNode) };
type GuideContext = { onUpdateFound: (u: UpdateInfo) => void; notify: (text: string) => void };

const PAGES: Page[] = [
  {
    title: "Welcome to Family Tree",
    body: (
      <>
        <p>This program keeps your family history on this computer. It works without the internet. The only thing it ever contacts is the program's own download page, once when it starts, to ask whether a newer version exists. Nothing about you or your family is sent, and you can turn even that off on the last page of this guide. The small map pin after a place, and the Find a Grave and FamilySearch links, open your web browser only when you click them.</p>
        <p>There is <strong>no Save button</strong>. Every change is saved the moment you make it.</p>
        <p>This short guide explains the few things worth knowing. You can read it again any time from the <strong>Help</strong> button.</p>
      </>
    ),
  },
  {
    title: "Your family lives in one file",
    body: (
      <>
        <p>Everything goes into a single file with the ending <strong>.ftree</strong>, for example <em>Our Family.ftree</em>, normally kept in Documents → Family Tree.</p>
        <ul>
          <li>People, dates, places, notes <strong>and photos</strong> are all inside that one file.</li>
          <li>To move to another computer or make a copy, copy that one file. Nothing else is needed.</li>
          <li>The program keeps dated spare copies in a <em>Backups</em> folder next to it, and <strong>Back up</strong> in the toolbar makes one whenever you like.</li>
          <li>Nothing is locked in. <strong>Export…</strong> on the People screen writes a standard .ged file that other family-tree programs can open.</li>
        </ul>
      </>
    ),
  },
  {
    title: "Starting out",
    body: (
      <>
        <p>On the first screen you have three choices:</p>
        <ul>
          <li><strong>Start a new family tree</strong> makes an empty file. Add yourself or a parent first and build out from there.</li>
          <li><strong>Open a family tree</strong> opens an .ftree file you already have, for example one copied from another computer.</li>
          <li><strong>Import from another program</strong> brings in a family you built in Legacy, Family Tree Maker, Ancestry and similar programs. Those programs can save a <strong>.ged</strong> file; that is what you import.</li>
        </ul>
      </>
    ),
  },
  {
    title: "How importing works",
    body: (
      <>
        <p>Importing a .ged file creates a new family file from it: people, families, dates, places and notes come across.</p>
        <p><strong>Photos are different.</strong> The .ged file does not contain pictures, only the names of picture files on the old computer. So the import asks <em>where the photos are</em>. Point it at the folder, drive or shared folder that holds them, and it finds each one by name and stores a copy inside your family file.</p>
        <p>Photos it cannot find are remembered. You can try another folder later, pick a single photo by hand on a person's page, or give up on it. A report at the end lists exactly what was found and what was not.</p>
      </>
    ),
  },
  {
    title: "Day to day",
    body: (
      <>
        <ul>
          <li><strong>List view</strong> shows everyone. Click a name to open them; click the little circle to give them a photo.</li>
          <li><strong>Family view</strong> shows one couple side by side, their parents above and their children below, the way Legacy does. Click a parent to go up a generation, or a child to go down to their own family. <strong>Home</strong> brings you back to the family the tree opens on; on any person's page, <strong>Make home person</strong> chooses whose family that is.</li>
          <li><strong>Tree view</strong> draws several generations around one person. Click any box to move the center.</li>
          <li><strong>To find out</strong> lists what is still missing, such as a burial place, so you know what to research next.</li>
          <li>Under any fact, <em>Add a source</em> records the census, certificate or letter that proves it, for when a date looks doubtful later.</li>
          <li><strong>Print</strong> buttons in the family and tree views make a family group sheet or a four-generation pedigree chart. You see the page first; in the print window you can also choose “Save as PDF”.</li>
          <li>The round green <strong>pin</strong> after a place name shows that place on a map, in your web browser.</li>
          <li>The two <strong>magnifying glasses</strong> make everything smaller or larger.</li>
          <li>Removed a person by mistake? An <strong>Undo</strong> appears straight away at the bottom of the screen.</li>
        </ul>
      </>
    ),
  },
  {
    title: "New versions",
    body: (ctx) => (
      <>
        <p>Improvements come out now and then as new versions. When one exists, a strip appears at the top of the window with a <strong>Download</strong> button. Installing a new version over the old one never touches your family file.</p>
        <UpdateSettings onUpdateFound={ctx.onUpdateFound} notify={ctx.notify} />
      </>
    ),
  },
];

/** The first-run guide. Shows itself once; `open` forces it (Help button). */
export function Guide({ open, startAt = "start", onClose, onUpdateFound, notify }: { open: boolean; startAt?: "start" | "updates"; onClose: () => void; onUpdateFound: (u: UpdateInfo) => void; notify: (text: string) => void }) {
  const ctx: GuideContext = { onUpdateFound, notify };
  const [page, setPage] = useState(0);
  useEffect(() => { if (open) setPage(startAt === "updates" ? PAGES.length - 1 : 0); }, [open, startAt]);
  const last = page === PAGES.length - 1;
  const close = () => { markSeen(); onClose(); };
  return (
    <Dialog
      open={open}
      title={PAGES[page].title}
      onClose={close}
      wide
      footer={
        <>
          <span className="guide-steps left" aria-label={`Page ${page + 1} of ${PAGES.length}`}>
            {PAGES.map((_, i) => <span key={i} className={i === page ? "dot on" : "dot"} />)}
          </span>
          {page > 0 && <button className="btn" onClick={() => setPage(page - 1)}>← Back</button>}
          {!last && <button className="btn link" onClick={close}>Skip</button>}
          {last
            ? <button className="btn primary" onClick={close}>Let's start</button>
            : <button className="btn primary" onClick={() => setPage(page + 1)}>Next →</button>}
        </>
      }
    >
      <div className="guide-body">{typeof PAGES[page].body === "function" ? PAGES[page].body(ctx) : PAGES[page].body}</div>
    </Dialog>
  );
}
