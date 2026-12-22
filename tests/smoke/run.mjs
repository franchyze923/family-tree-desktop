// Starts the Vite dev server, runs the headless-Chrome smoke test against it with a
// fake Tauri bridge (mock-tauri.js), writes screenshots to tests/smoke/shots, stops Vite.
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const here = path.dirname(fileURLToPath(import.meta.url));
const shots = path.join(here, 'shots');
mkdirSync(shots, { recursive: true });

const vite = spawn('npx', ['vite', '--port', '1420', '--strictPort'], { cwd: path.join(here, '..', '..'), stdio: 'ignore' });
const ready = async () => {
  for (let i = 0; i < 60; i++) {
    try { await fetch('http://localhost:1420/'); return; } catch { await new Promise(r => setTimeout(r, 250)); }
  }
  throw new Error('vite did not start');
};
let code = 1;
try {
  await ready();
  code = await new Promise((resolve) => {
    const p = spawn(process.execPath, [path.join(here, 'smoke.mjs'), shots], { stdio: 'inherit' });
    p.on('exit', (c) => resolve(c ?? 1));
  });
} finally {
  vite.kill();
}
process.exit(code);
