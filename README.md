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

## Tests

```bash
npm test
```

`npm run test:rust` runs the backend unit tests (dates, migrations, people, families,
events, backups). `npm run test:ui` drives the real UI in headless Chrome against a fake
Tauri bridge (`tests/smoke/mock-tauri.js`) and writes screenshots to `tests/smoke/shots/`.
It needs Google Chrome installed.
