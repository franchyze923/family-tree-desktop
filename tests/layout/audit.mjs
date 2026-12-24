// Layout audit: loads every screen with very long names at the window sizes and text zooms
// the parents are likely to use, on a simulated Mac and a simulated Windows (wider fonts,
// classic 17 px scrollbars, display scaling = smaller effective widths), and reports anything
// that overflows sideways, pokes past the window, clips text or wraps the toolbar.
// Run: npm run test:layout   (takes a few minutes; screenshots and findings.txt land in tests/layout/out)
import puppeteer from 'puppeteer-core';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
const HERE = path.dirname(fileURLToPath(import.meta.url)); const ROOT = path.join(HERE, '..', '..'); const OUT = path.join(HERE, 'out'); const PORT = '1432';
fs.mkdirSync(OUT, { recursive: true });
const SEED = fs.readFileSync(path.join(HERE, 'seed.js'), 'utf8'); // body of an evaluateOnNewDocument script: a family with long names
const vite = spawn('npx', ['vite', '--port', PORT, '--strictPort', '--bypass-lock'], { cwd: ROOT, stdio: 'ignore', env: process.env });
for (let i = 0; i < 60; i++) { try { await fetch(`http://localhost:${PORT}/`); break; } catch { await new Promise(r => setTimeout(r, 250)); } }
const SIZES = [[1920, 1000], [1536, 800], [1366, 740], [1280, 680], [1100, 650]];
const ZOOMS = [1.0, 1.3, 1.6, 2.0];
const PLATFORMS = ['mac', 'win'];
const findings = [];
const note = (ctx, what) => findings.push(`${ctx} :: ${what}`);
try {
  const browser = await puppeteer.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true, args: ['--no-sandbox'] });
  for (const plat of PLATFORMS) for (const [w, h] of SIZES) for (const z of ZOOMS) {
    const page = await browser.newPage();
    page.on('pageerror', e => note(`${plat} ${w} z${z}`, 'PAGEERROR ' + e.message));
    await page.setViewport({ width: w, height: h, deviceScaleFactor: 1 });
    await page.evaluateOnNewDocument(fs.readFileSync(`${ROOT}/tests/smoke/mock-tauri.js`, 'utf8'));
    await page.evaluateOnNewDocument(SEED);
    await page.evaluateOnNewDocument((z, plat) => {
      window.__MOCK_STATE__.settings.text_zoom = z;
      if (plat === 'win') {
        document.addEventListener('DOMContentLoaded', () => {
          const st = document.createElement('style');
          st.textContent = `:root{font-family:Arial,sans-serif !important;--serif:"Times New Roman",serif} ::-webkit-scrollbar{width:17px;height:17px} ::-webkit-scrollbar-thumb{background:#aaa} ::-webkit-scrollbar-track{background:#eee}`;
          document.head.appendChild(st);
        });
      }
    }, z, plat);
    await page.goto(`http://localhost:${PORT}/`, { waitUntil: 'networkidle0' });
    const ctx = `${plat} ${w}x${h} zoom ${z}`;
    const check = async (screen) => {
      await new Promise(r => setTimeout(r, 250));
      const r = await page.evaluate(() => {
        const out = []; const vw = document.documentElement.clientWidth;
        const skip = (el) => el.closest('.tree-canvas, .tree-svg, svg, .print-page, dialog:not([open])');
        // 1. horizontally scrollable containers (other than the tree canvas and the paper preview)
        for (const el of document.querySelectorAll('*')) {
          if (skip(el) || el.matches('.tree-canvas, .print-page')) continue;
          const cs = getComputedStyle(el);
          if (el.scrollWidth > el.clientWidth + 2 && (cs.overflowX === 'auto' || cs.overflowX === 'scroll') && el.clientWidth > 0) out.push(`H-SCROLL ${el.className || el.tagName} ${el.scrollWidth}>${el.clientWidth}`);
          // 2. clipped text without ellipsis
          if (el.scrollWidth > el.clientWidth + 2 && cs.overflowX === 'hidden' && cs.textOverflow !== 'ellipsis' && el.clientWidth > 0 && el.textContent.trim() && !el.matches('.ped-box .name')) out.push(`CLIPPED ${el.className || el.tagName} "${el.textContent.trim().slice(0, 30)}"`);
        }
        // 3. elements poking past the viewport
        for (const el of document.querySelectorAll('button, h1, h2, .chip, .family-card, .section, .toolbar, .tree-bar, .print-bar, .family-tools, input, select')) {
          if (skip(el)) continue; const b = el.getBoundingClientRect(); if (b.width === 0) continue;
          if (b.right > vw + 1 || b.left < -1) out.push(`OFFSCREEN ${el.className || el.tagName} right=${Math.round(b.right)} vw=${vw}`);
        }
        // 4. toolbar on more than one row
        const tb = document.querySelector('.toolbar');
        if (tb) { const tops = new Set([...tb.querySelectorAll(':scope > .btn')].map(b => Math.round(b.getBoundingClientRect().top))); if (tops.size > 1) out.push(`TOOLBAR WRAPS to ${tops.size} rows (height ${Math.round(tb.getBoundingClientRect().height)})`); }
        // 5. buttons whose text wraps inside (nowrap should prevent, but icons+labels)
        for (const el of document.querySelectorAll('.btn')) { if (skip(el)) continue; const cs = getComputedStyle(el); const lh = parseFloat(cs.lineHeight) || parseFloat(cs.fontSize) * 1.4; if (el.getBoundingClientRect().height > lh * 2.2 + 16 && !el.matches('.big, .recent-card')) out.push(`TALL BUTTON ${el.className} "${el.textContent.trim().slice(0, 25)}" h=${Math.round(el.getBoundingClientRect().height)}`); }
        return [...new Set(out)];
      });
      for (const f of r) note(`${ctx} [${screen}]`, f);
      return r.length;
    };
    const click = async (sel, text) => { const h = await page.evaluateHandle((sel, text) => [...document.querySelectorAll(sel)].find(b => b.textContent.trim().startsWith(text)), sel, text); if (!h.asElement()) { note(ctx, `no ${sel} "${text}"`); return false; } await h.asElement().evaluate(el => el.click()); return true; };
    const shotIf = async (name, n) => { if (n && z === 1.3 && w === 1366) await page.screenshot({ path: `${OUT}/${plat}-${w}-z${z}-${name}.png` }); };
    try {
    await page.waitForSelector('.family-couple'); await shotIf('family', await check('family'));
    await click('.toolbar .btn', 'Tree'); await page.waitForSelector('.tree-svg'); await new Promise(r => setTimeout(r, 400)); await shotIf('tree', await check('tree'));
    await click('.toolbar .btn', 'Family'); await page.waitForSelector('.family-card .btn');
    await click('.family-card .btn', 'Open details'); await page.waitForSelector('.person-head'); await shotIf('person', await check('person'));
    await click('.person-head .actions .btn', 'Edit'); await page.waitForSelector('dialog[open]').catch(() => {}); await shotIf('edit', await check('edit-dialog'));
    await page.keyboard.press('Escape'); await new Promise(r => setTimeout(r, 200));
    await click('.toolbar .btn', 'List'); await page.waitForSelector('.people'); await shotIf('list', await check('list'));
    await click('.toolbar .btn', 'To find out'); await page.waitForSelector('.research'); await shotIf('research', await check('research'));
    await click('.toolbar .btn', 'Home'); await page.waitForSelector('.family-tools');
    await click('.family-tools .btn', 'Print family'); await page.waitForSelector('.sheet'); await shotIf('print', await check('print'));
    } catch (e) { note(ctx, 'STEP FAILED ' + e.message.split('\n')[0]); }
    await page.close();
  }
  // Welcome screen, no tree
  for (const plat of PLATFORMS) for (const [w, h] of [[1366, 740], [1100, 650]]) for (const z of [1.0, 1.6, 2.0]) {
    const page = await browser.newPage(); await page.setViewport({ width: w, height: h });
    await page.evaluateOnNewDocument(fs.readFileSync(`${ROOT}/tests/smoke/mock-tauri.js`, 'utf8'));
    await page.evaluateOnNewDocument((z) => { localStorage.setItem('familytree.guide.seen', '1'); window.__MOCK_STATE__.settings.text_zoom = z; }, z);
    await page.goto(`http://localhost:${PORT}/`, { waitUntil: 'networkidle0' }); await page.waitForSelector('.welcome');
    const r = await page.evaluate(() => { const out = []; const vw = document.documentElement.clientWidth; for (const el of document.querySelectorAll('button, h1, .recent-card')) { const b = el.getBoundingClientRect(); if (b.right > vw + 1) out.push(`OFFSCREEN ${el.className} right=${Math.round(b.right)}`); } const c = document.querySelector('.content'); if (c.scrollWidth > c.clientWidth + 2) out.push(`H-SCROLL content ${c.scrollWidth}>${c.clientWidth}`); return out; });
    for (const f of r) note(`${plat} ${w} zoom ${z} [welcome]`, f);
    await page.close();
  }
  await browser.close();
} finally { vite.kill(); const EXPECTED = [/H-SCROLL tree-scroll/, /TALL BUTTON btn link parent/]; // the tree canvas scrolls on purpose; parent links may wrap to several lines
const real = findings.filter(f => !EXPECTED.some(r => r.test(f)));
fs.writeFileSync(`${OUT}/findings.txt`, real.join('\n')); }
console.log(`${findings.length} observations, ${findings.length - (typeof real === 'undefined' ? 0 : real.length)} expected, see ${OUT}/findings.txt`);
process.exit(typeof real !== 'undefined' && real.length ? 1 : 0);
