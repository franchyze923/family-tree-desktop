// Starts the Vite dev server, runs the headless-Chrome smoke test against it with a
// fake Tauri bridge (mock-tauri.js), writes screenshots to tests/smoke/shots, stops Vite.
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const here = path.dirname(fileURLToPath(import.meta.url));
const shots = path.join(here, 'shots');
mkdirSync(shots, { recursive: true });

// Own port so the test can run while `npm run tauri dev` (port 1420) is open.
const PORT = process.env.SMOKE_PORT ?? '1430';
const vite = spawn('npx', ['vite', '--port', PORT, '--strictPort', '--bypass-lock'], { cwd: path.join(here, '..', '..'), stdio: 'ignore', env: { ...process.env, SMOKE_PORT: PORT } });
const ready = async () => {
  for (let i = 0; i < 60; i++) {
    try { await fetch(`http://localhost:${PORT}/`); return; } catch { await new Promise(r => setTimeout(r, 250)); }
  }
  throw new Error('vite did not start');
};
let code = 1;
try {
  await ready();
  code = await new Promise((resolve) => {
    const p = spawn(process.execPath, [path.join(here, 'smoke.mjs'), shots], { stdio: 'inherit', env: { ...process.env, SMOKE_PORT: PORT } });
    p.on('exit', (c) => resolve(c ?? 1));
  });
} finally {
  vite.kill();
}
process.exit(code);
