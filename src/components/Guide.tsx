import { useEffect, useState } from "react";
import { Dialog } from "./ui";

const SEEN_KEY = "familytree.guide.seen";

export function guideSeen(): boolean {
  try { return localStorage.getItem(SEEN_KEY) === "1"; } catch { return false; }
}
function markSeen() {
  try { localStorage.setItem(SEEN_KEY, "1"); } catch { /* private mode or similar */ }
}

type Page = { title: string; body: React.ReactNode };

const PAGES: Page[] = [
  {
    title: "Welcome to Family Tree",
    body: (
      <>
        <p>This program keeps your family history on this computer. It works without the internet and sends nothing anywhere.</p>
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
          <li><strong>People</strong> lists everyone. Click a name to open them; click the little circle to give them a photo.</li>
          <li><strong>Tree</strong> draws the family around one person. Click any box to move the centre.</li>
          <li><strong>To find out</strong> lists what is still missing, such as a burial place, so you know what to research next.</li>
          <li><strong>Sources</strong> keeps track of where facts came from. Under any fact, <em>Add a source</em> records the census, certificate or letter that proves it.</li>
          <li><strong>A−</strong> and <strong>A+</strong> make the text smaller or larger everywhere.</li>
          <li>Removed a person by mistake? An <strong>Undo</strong> appears straight away at the bottom of the screen.</li>
        </ul>
      </>
    ),
  },
];

/** The first-run guide. Shows itself once; `open` forces it (Help button). */
export function Guide({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [page, setPage] = useState(0);
  useEffect(() => { if (open) setPage(0); }, [open]);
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
      <div className="guide-body">{PAGES[page].body}</div>
    </Dialog>
  );
}
