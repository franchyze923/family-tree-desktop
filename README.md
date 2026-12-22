# Family Tree

A simple, fully offline genealogy program for Windows and macOS, in the spirit of
the classic Family Tree Maker. Designed for older users: large type, few screens,
nothing hidden, no Save button to forget.

See [docs/PLAN.md](docs/PLAN.md) for the decisions, scope and data model.

## Stack

- Tauri 2 (Rust backend, system webview) — ~15 MB install, built-in updater
- React + TypeScript frontend, styled as a classic desktop app
- SQLite, one `.ftree` file per family tree, photos stored inside it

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
git clone <this repo>
cd family-tree
npm install
npm run tauri dev
```

`npm run tauri build` makes an installer under
`src-tauri\target\release\bundle\` (an `.msi` and an NSIS `.exe` setup). Unsigned
installers show a SmartScreen "unrecognised app" warning on first run; click
"More info" then "Run anyway". Code signing removes that and is a later step.

Notes for Windows: HEIC photos (iPhone) convert via `sips` on macOS only; on Windows
they are reported as "could not add" until a converter is wired in. Headless UI tests
need Google Chrome at its default install path.

## Tests

```bash
npm test
```

`npm run test:rust` runs the backend unit tests (dates, migrations, people, families,
events, backups). `npm run test:ui` drives the real UI in headless Chrome against a fake
Tauri bridge (`tests/smoke/mock-tauri.js`) and writes screenshots to `tests/smoke/shots/`.
It needs Google Chrome installed. It runs on port 1430, so it can run while `npm run tauri dev` is open.
