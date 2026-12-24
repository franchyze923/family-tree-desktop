# Family Tree — project plan

Working title: **Family Tree** (rename later; it only appears in the window title,
installer and file extension).

A simple, fully offline genealogy program for Windows and macOS, in the spirit of
the classic Family Tree Maker. Built for two or three users who are not computer
people: large type, few screens, nothing hidden, no "Save" button to forget.

## Decisions

| Area | Decision | Why |
|---|---|---|
| Shell | Tauri 2 (Rust backend, system webview) | ~15 MB install, instant start, low memory, built-in signed updater. Looks and behaves like a normal installed program; no browser, no URL, no network needed. |
| UI | TypeScript + React, styled to look like a classic desktop app | Fast iteration on a large-type accessible UI. Identical layout on both OSes. |
| Database | SQLite, one `.ftree` file per family tree | Users understand "my family file". Copy to USB, email it, back it up. |
| Photos | Stored inside the SQLite file as blobs (resized original + thumbnail) | Keeps "one file = everything" true. Far more important for this audience than file size. |
| Dates | Structured fuzzy dates (text as typed + sort key + qualifier) | Genealogy dates are "abt 1890", "bef 1902". Never force a full date. |
| Saving | Autosave on every change + dated automatic backups | Older users forget to save. Backups make schema migrations and mistakes recoverable. |
| Interop | GEDCOM 5.5.1 import/export (v2) | The lingua franca; old FTM exports it. Not needed for v1. |
| Updates | Tauri updater plugin with a "Check for updates" button; hand-delivered installers as fallback | "Press the blue button" is explainable over the phone. Data lives in Documents, so reinstalling never touches it. |
| Signing | Apple Developer account + notarization required before handing out Mac builds | Unsigned Mac apps are effectively unopenable for this audience. Windows signing can wait (one-time SmartScreen click). |

Users: 2–3 people on machines we control access to. Tree size expected in the
hundreds to low thousands of people. Blobs-in-SQLite and a DOM-rendered SVG
chart are comfortably fine at that scale.

## Version 1 scope

- Create a new tree, open an existing `.ftree`, recent files list, reopen last file on start
- Add / edit / delete people: names, sex, living flag, profile photo
- Relationships: parents, spouses/partners (multiple unions), children, with ordering
- Events on people and families: birth, death, burial, marriage, divorce, residence, custom
- Notes on people, families and events (plain text, large editor)
- Photos: add from file, auto-rotate from EXIF, caption, link to one or more people, set as profile photo
- Family view (FTM classic: person center, parents above, spouse beside, children below)
- Pedigree chart (ancestors fanning out), zoom and pan, click a box to navigate
- People list with search by name
- Undo for the last several actions
- Autosave + automatic backups (keep last 10) + "Make a backup copy" button
- Print: family group sheet, pedigree chart
- Installers: `.dmg` (universal) and `.exe` (NSIS, with WebView2 offline runtime)
- View menu zoom (text size) persisted in settings

## Version 2

- GEDCOM import and export
- In-app updater wired to a release feed
- Descendant chart
- Sources and citations UI (schema exists from v1)
- Relationship calculator ("how is Mary related to me")

## Later / maybe

- Duplicate detection, timeline view, place list, date calculator

## Data model (SQLite)

Classic GEDCOM shape: individuals and families (unions). This handles multiple
marriages, step-children and adoption without special cases.

```
person        id, given_names, surname, maiden_name, nickname, sex, is_living,
              profile_media_id, notes, created_at, updated_at, deleted_at
family        id, partner1_id, partner2_id, notes, created_at, updated_at, deleted_at
family_child  family_id, person_id, sort_order, relationship (biological|adopted|step|foster)
event         id, owner_type (person|family), owner_id, kind, date_text, date_sort,
              date_qualifier (exact|about|before|after|between|estimated),
              date_sort_end, place, description, notes, sort_order
media         id, kind (photo), original BLOB, thumbnail BLOB, mime, width, height,
              caption, date_text, date_sort, created_at
media_link    media_id, owner_type (person|family|event), owner_id, sort_order
source        id, title, author, publication, repository, notes          -- v2 UI
citation      id, source_id, owner_type, owner_id, page, quality, notes  -- v2 UI
setting       key, value
schema_meta   version, app_version_written, migrated_at
```

Rules:
- Soft delete (`deleted_at`) so undo is trivial and nothing is lost by accident.
- Every write is one transaction; the file is always consistent.
- `schema_meta.version` drives forward-only migrations run on open, after a backup.
- Photos: original resized to max 2500 px on the long edge, thumbnail 300 px, JPEG.

## File locations

- Trees: `~/Documents/Family Tree/<name>.ftree`
- Backups: `~/Documents/Family Tree/Backups/<name> YYYY-MM-DD HHMM.ftree`
- Settings (recent files, zoom): Tauri app config dir

## UI principles

- Minimum 16–18 px type, user zoom in the View menu, high contrast
- Big buttons with icon **and** label; nothing only on hover or right-click
- Three primary screens: Family view, Person page, People list. Charts and Print are
  toolbar buttons from those.
- One panel at a time; no stacked dialogs
- Plain-language confirmations ("Remove John Smith from this tree? You can undo this.")
- Works at Windows 125–150 % display scaling
- Native OS dialogs for open/save/print

## Architecture

```
src/            React + TypeScript frontend
  app/          shell, routing between the three screens, menus
  features/     people, families, events, media, charts, print, backups
  components/   large-type primitives (Button, Field, Panel, Dialog)
  lib/          fuzzy date parsing, name formatting, Tauri command client
src-tauri/      Rust backend
  src/db/       rusqlite connection, migrations, repositories
  src/commands/ one Tauri command per operation; typed, returns plain structs
  src/media/    image decode, EXIF orientation, resize, thumbnail
  src/backup/   dated copies, pruning
  src/gedcom/   (v2) parser and writer
```

Frontend never touches SQL. Every operation is a Rust command with a typed request
and response. Undo is implemented in Rust as an inverse-operation stack.

## Development

- `npm install` then `npm run tauri dev`
- Rust unit tests for dates, migrations, GEDCOM; Vitest for the frontend
- Release: `npm run tauri build` per platform; signing + notarization on macOS

## Status

- **Done (2026-12-22):** Rust data layer with SQLite schema v1, forward-only migrations,
  backup-before-upgrade, daily automatic backup on open, fuzzy date parser, people /
  families / events repositories with unit tests, typed Tauri commands. Frontend: welcome
  screen (new / open / recent), people list with search, add/edit person, person page with
  parents, spouses and children, facts, autosaving notes, remove with undo, text zoom.
  Headless-Chrome smoke test with a fake Tauri bridge.
- **Done (2026-12-22, later):** tan/green theme and tree app icon. Hourglass tree chart
  (SVG) with re-center on click, generations and zoom. Photos: multi-select add, EXIF
  rotation, resized copy + thumbnail stored as blobs (schema v2 adds media.deleted_at),
  HEIC via `sips` on macOS, captions and dates, profile photo shown in lists, chips and
  chart boxes, remove with undo, save a copy.
- **Done (2026-12-23):** missing photos listed on the person page with find-by-hand;
  first-run guide and Help button; visual pass: serif headings and names, tree chart with
  curved branches, round portraits with silhouettes, generation-colored frames, box
  shadows and a gentle slide on re-center; people list grouped by surname with sticky
  letters; recent trees as cards (name, people count, last changed) via `recent_trees`;
  one drawn SVG icon set (`Icons.tsx`) replacing emoji so Windows and macOS match.
- **Done (2026-12-23, later):** sources and citations (schema v6 adds citation.quote and
  date_text; `db/sources.rs`; importer reads SOUR/REPO records, inline sources, PAGE,
  QUAY, DATA/TEXT; person page shows citations under each fact, the marriage and the
  person; Sources screen with usage list; citation dialog can create the source on the
  spot). GEDCOM 5.5.1 export (`gedcom/export.rs`) with photos copied to "<name> media",
  `_RESEARCH` for research notes, round-trip test. Importer now keeps photo captions and
  dates and prefers the non-maiden NAME as primary.
- **Done (2026-12-23, evening):** Legacy extras. Schema v7 adds person.title and a
  person_link table. Importer reads NPFX/TITL under NAME as the title, and web links from
  _FGLINK/_FSLINK/_LINK/WWW-style tags anywhere under the person, building Find a Grave
  and FamilySearch addresses from bare _FGRAVE/_FSFTID ids. Links show as chips under the
  name, open in the browser via the opener plugin, can be added and removed. Export writes
  NPFX and _LINK/_LABEL; round-trip test covers both.
- **Done (2026-12-23, night):** first release v0.1.0 on GitHub (repo now public; history
  scrubbed of two real names and the author email), scripts/release.sh and
  docs/RELEASING.md. Update check: updates.rs asks GitHub's latest-release API once on
  start-up (ureq, 8 s timeout, generic User-Agent), compares semver, picks the installer
  for this OS; banner with Download / What's new / Not now / Skip this version; settings
  check_updates + skip_version; guide page "New versions" with version, Check now and the
  switch. Guide wording changed to admit the one network request.
- **Done (2026-12-24):** Family view (asked for by the parents, modeled on Legacy 10):
  screens/FamilyView.tsx shows the couple side by side (husband left), each with "Son of /
  Daughter of" parent links that move the view up, marriage facts between them, spouse
  switcher for several marriages, children numbered below with dates; clicking a child
  moves the view down to their own family. Add spouse / Add child reuse PersonPicker.
  Toolbar "Family" button and one on the person page. Version pill in the corner.
  Opening a tree lands on the family view of its start person: the home person (setting
  `home_person` in the tree file, set with "Make home person" on the person page), else
  the last person viewed (`last_viewed`, noted on every person/family visit), else the
  first person by surname with a spouse or children. Empty trees still open on the list.
- **Done (2026-12-24):** tree chart redesign: light cards (250×78) with a sex-colored edge
  strip, soft shadow, two-line names (given / SURNAME) sized to fit by canvas measurement
  before any ellipsis (TreeView `fit`, `givenCandidates`), thinner connectors, no grid
  paper, halo on the focus card. Family view: fixed-width middle column, names wrap at
  word boundaries, portrait stacks above the name in narrow cards (container query),
  toolbar trimmed at 1120 px and 990 px so it never wraps at the 900 px minimum.
- **2026-12-24, printing and ages:** `PrintSheet` screen previews a white sheet and sends it to the system dialog through the new `print_page` command (`WebviewWindow::print`; `window.print()` is a no-op in WKWebView, so the research list now goes through the command too). Two layouts: family group sheet (husband, wife, marriage, children with spouses; blank lines for the unknown) and a four-generation pedigree chart (nested flex, Ahnentafel numbers, empty dashed boxes keep the shape). Print CSS resets the fixed-height app shell. Family view shows each child's age (living) or age at death from the YYYYMMDD sort keys (`src/lib/age.ts`); year-only dates read "about".
- **2026-12-24, Sources button dropped:** the imported tree had four sources, each cited once, and nobody opened the screen. `SourcesList` and the `sources` route stay; only the toolbar button went (one line in `App.tsx` brings it back). Citations under facts and "Add a source" are unchanged.
- **2026-12-24, layout audit (Windows and Mac):** `tests/layout/audit.mjs` (`npm run test:layout`) walks every screen with long names at 1920/1536/1366/1280/1100 px, text zoom 1.0 to 2.0, simulated Windows (Arial, 17 px scrollbars). It found the toolbar wrapping at 1366 px even at zoom 1.0 and at every size once zoomed, because the breakpoints were in px and ignored the zoom. Replaced by `useToolbarFit`: the toolbar is measured after render/resize and `data-density` 0 to 5 steps the labels away until it fits (5 = icons only, tooltips remain). Also fixed: family view stacking now a container query in rem (follows zoom); search row, list tools, edit form grid, update banner and the spouse heading all wrap; Windows gets slim styled scrollbars (`html.win`). Remaining findings are intended (tree canvas scrolls; parent links wrap).
- **Next:** Windows pass on a real PC (title bar, print dialog, scrollbars), proper undo stack, merge duplicates, date sanity checks.

## Open items

- Final app name and `.ftree` extension name
- Apple Developer account for signing
- Where the update feed lives (GitHub Releases is the easy default)
- **GEDCOM import** (Dec 2026): 5.5/5.5.1, encodings incl. ANSEL, people/families/events/notes/photos-next-to-file. Sources skipped. Tested against a Legacy 10 export (3.6k people) by the user.
- **To find out** (Dec 2026): research list. Backend `db/research.rs` computes gaps per person (birth date/place, death date/place + burial place for deceased, father, mother, marriage date/place once per family on partner1, photo). Per-tree on/off list in `setting.research_items`. `research_dismissal` table = "couldn't find this" with note; `person.research_notes`. Schema v3. UI: toolbar screen with filters (item, surname, birth/death place) + print; strip on person page where each pill opens the right dialog (fact with preset kind, parent picker, photo picker) and ✕ dismisses.
- **Import photos, retries** (Dec 2026): import asks for a photo folder (recursive index by file name, recycle bins skipped), streams progress over the `import-progress` event with Cancel / Skip the photos, and ends with a report listing every photo found and not found (stored in `setting.last_import_report`, reopenable from the People list). Photos not found go into `missing_photo` (schema v4; backfilled from the stored report on upgrade). "Look for the missing photos in another folder" can be run any number of times from the report or the People list; "Stop looking" dismisses the rest.
- **Duplicate-aware photo matching** (Dec 2026): the folder index keeps every file per name; `pick_candidate` prefers the copy whose parent folders match the original path, then larger files, then shorter paths, and notes the choice in the report. `media.content_hash` (schema v5, FNV-1a 64 + length) makes `store_photo` link an identical picture instead of storing it again, within an import and across later "look again" runs.
- **HEIC everywhere** (Dec 2026): `heic-rs` 0.2 (pure Rust, MIT/Apache) decodes iPhone photos on all platforms; detection is by `ftyp` brand, not extension. macOS `sips` remains only as a fallback if the decoder rejects a file. Evaluated against `heif-oxide` 0.4 (also fine, ~2x slower) and `heic` (AGPL, rejected on licence).
- **Parallel scan and photo pipeline** (Dec 2026): `walk_parallel` lists folders on 16 threads (network shares are latency-bound), `prepare_photos_parallel` reads, fingerprints and resizes photos on up to 6 threads while the main thread does the SQLite work in order. Cancel and Skip still work; the report is unchanged.
