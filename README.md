# Family Tree

A simple, fully offline genealogy program for Windows and macOS, in the spirit of
the classic Family Tree Maker. Designed for older users: large type, few screens,
nothing hidden, no Save button to forget.

See [docs/PLAN.md](docs/PLAN.md) for the decisions, scope and data model.

## What it does

- **One file per family tree** (`.ftree`). Everything is inside it: people, relationships,
  facts, notes, photos, research notes, import reports. Copy the file to a USB stick or
  another computer and open it there. Every change is saved immediately; dated backups
  are kept in a `Backups` folder next to the tree (once a day on open, before upgrades
  and imports, and on demand).
- **People** with names, nicknames, maiden names, living/deceased, fuzzy dates
  ("about 1890", "between 1910 and 1920"), places, facts and free-text notes.
- **Families**: parents, spouses (multiple marriages), children (biological, adopted,
  step, foster), with a Legacy-style family view (couple side by side, parents above,
  children below, each child's age or age at death) and an interactive tree chart you
  re-center by clicking.
- **Recently opened** list on the start screen, each with "Show in Finder" (or File
  Explorer on Windows) to find the file itself; the Back up message offers the same.
- **Map pins** after every place name open that place in Google Maps in the browser.
- **Printing**: a family group sheet (couple, facts, children with their spouses) and a
  four-generation pedigree chart, previewed on screen and sent to the system print
  window, where "Save as PDF" is an option too.
- **Photos** stored inside the tree: click the initial circle on a person or in the
  people list to set a profile photo; captions, dates, viewer, remove with undo,
  save a copy out. Resized to 2400 px on the long side plus a thumbnail.
- **Import from other programs** (GEDCOM 5.5/5.5.1, as exported by Family Tree Maker,
  Legacy, Ancestry and others; UTF-8, ANSI, UTF-16 and ANSEL encodings). Imports
  people, families, events, notes and photos. Asks where the photos are and matches
  them by file name anywhere under that folder, preferring the copy whose folders match
  the original path; identical pictures are stored once. Live progress with the latest
  photos spotted, Cancel and Skip the photos. Ends with a report of every photo found
  and not found that can be saved as text and reopened later. Photos not found are
  remembered; "Look for them…" in the list view tries another folder, any number of times.
  Sources and citations come across too (SOUR records, inline sources, PAGE, QUAY,
  quoted text), as do photo captions and dates, name titles (Dr, Rev) and web links such
  as Find a Grave memorials and FamilySearch profiles, which open in the browser from the
  person's page.
- **Sources and citations**: every fact, marriage or person can cite a source (a census,
  certificate, letter, website) with where in it, what it says and how reliable it is.
  A new source can be created on the spot from any fact. (A Sources screen listing every
  source and who cites it exists in the code but has no toolbar button: the family never
  used it.)
- **Export** to GEDCOM 5.5.1 (UTF-8), so nothing is locked in: people, families, facts,
  notes, research notes, sources and citations, and photos copied into a folder next
  to the file with captions and dates. A round-trip test imports the export back and
  checks what matters survived.
- **To find out**: a research list of what is missing per person (birth and death
  dates and places, burial place, parents, marriage date and place, photo), filterable
  by item, surname and place, printable. Each person's page shows a "Still to find"
  strip where every item opens the right dialog; items can be marked "couldn't find"
  with a note, and each person has research notes.
- Text size control, works fully offline.

Not yet: printing of charts and group sheets, installers and code signing, auto-update,
undo for every change.

## Installing

Download the newest release from the
[releases page](https://github.com/franchyze923/family-tree-desktop/releases).
The app is not signed with a paid developer certificate, so each system asks once:

- **Mac**: open the `.dmg`, drag Family Tree to Applications, open it. macOS says it
  could not verify the app. Close that, go to **System Settings → Privacy & Security**,
  scroll to the message about Family Tree and press **Open Anyway**, then open the app
  again. If it says the app is "damaged", run this in Terminal first and open the disk
  image again: `xattr -d com.apple.quarantine ~/Downloads/Family-Tree-*.dmg`
- **Windows**: run the `-setup.exe`. SmartScreen shows "Windows protected your PC";
  press **More info**, then **Run anyway**.

## Stack

- Tauri 2 (Rust backend, system webview) — ~15 MB install, built-in updater
- React + TypeScript frontend, styled as a classic desktop app
- SQLite, one `.ftree` file per family tree, photos stored inside it (it is a plain
  SQLite database with our own tables; any SQLite tool can open it)

## Development

Prerequisites (macOS): Node 24 and Rust via rustup, both from Homebrew.

```bash
brew install node@24 rustup
export PATH="/opt/homebrew/opt/rustup/bin:$PATH"   # rustup is keg-only
rustup default stable
```

Then:

```bash
npm install
npm run tauri dev
```

Release builds: `npm run tauri build`.

### Windows

Install, in this order (all free):

1. **Visual Studio Build Tools** from https://visualstudio.microsoft.com/visual-cpp-build-tools/
   and tick the "Desktop development with C++" workload. Rust needs its linker.
2. **Rust** from https://rustup.rs (run `rustup-init.exe`, accept the defaults).
3. **Node 24 LTS** from https://nodejs.org.
4. **WebView2** is already part of Windows 10/11; nothing to install.

Then, in a fresh PowerShell or Command Prompt so the PATH changes are picked up:

```
git clone https://github.com/franchyze923/family-tree-desktop.git
cd family-tree-desktop
npm install
npm run tauri dev
```

`npm run tauri build` makes an installer under
`src-tauri\target\release\bundle\` (an `.msi` and an NSIS `.exe` setup). Unsigned
installers show a SmartScreen "unrecognised app" warning on first run; click
"More info" then "Run anyway". Code signing removes that and is a later step.

Notes for Windows: iPhone HEIC photos are decoded in pure Rust (the `heic-rs` crate),
so no converter needs installing. Headless UI tests need Google Chrome at its default
install path.

## Tests

`npm run test:layout` is a slower layout audit: every screen with long names at five
window widths and four text zooms, on a simulated Mac and Windows, reporting anything
that overflows or wraps the toolbar. Screenshots and findings go to `tests/layout/out`.

```bash
npm test
```

`npm run test:rust` runs the backend unit tests (dates, migrations, people, families,
events, backups, media, GEDCOM import and photo matching, research list). `npm run test:ui` drives the real UI in headless Chrome against a fake
Tauri bridge (`tests/smoke/mock-tauri.js`) and writes screenshots to `tests/smoke/shots/`.
It needs Google Chrome installed. It runs on port 1430, so it can run while `npm run tauri dev` is open.

## Privacy

Family data never leaves the computer. The app makes no network requests. Tree files
(`*.ftree`) and GEDCOM files (`*.ged`) are ignored by git so they cannot be committed
to this repository by accident. Test data in `tests/` and in the Rust tests is invented.

## Privacy and the network

The app never sends your family data anywhere. The one network request it makes is on
start-up, to GitHub's public releases page, to ask whether a newer version exists; it
carries no personal information. The last page of the in-app guide has a switch to turn
that off. Map pins after place names and the Find a Grave / FamilySearch links open the
system browser only when clicked; the app itself never fetches anything from them.
