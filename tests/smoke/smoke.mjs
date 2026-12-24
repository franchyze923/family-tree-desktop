import puppeteer from 'puppeteer-core';
import fs from 'node:fs';
const out = process.argv[2];
const browser = await puppeteer.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true, args: ['--no-sandbox'] });
const page = await browser.newPage();
await page.setViewport({ width: 1200, height: 800, deviceScaleFactor: 1 });
const errors = [];
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
page.on('pageerror', (e) => errors.push('PAGEERROR ' + e.message));
await page.evaluateOnNewDocument(fs.readFileSync(new URL('./mock-tauri.js', import.meta.url), 'utf8'));
await page.goto(`http://localhost:${process.env.SMOKE_PORT ?? '1430'}/`, { waitUntil: 'networkidle0' });
const shot = (n) => page.screenshot({ path: `${out}/${n}.png` });
const clickText = async (sel, text) => {
  const handle = await page.evaluateHandle((sel, text) => [...document.querySelectorAll(sel)].find(e => e.textContent.trim().includes(text)), sel, text);
  if (!handle.asElement()) throw new Error(`no ${sel} with text "${text}"`);
  await handle.asElement().click();
};

// First run: the guide shows itself. Page through it.
await page.waitForFunction(() => [...document.querySelectorAll('dialog[open] h2')].some(h => h.textContent === 'Welcome to Family Tree'));
await shot('0-guide');
let guidePages = 1;
while (!(await page.$eval('dialog[open] .dialog-foot .btn.primary', e => e.textContent.includes('start')))) { await page.click('dialog[open] .dialog-foot .btn.primary'); guidePages++; }
console.log('guide pages:', guidePages, '| last title:', await page.$eval('dialog[open] h2', e => e.textContent));
await page.click('dialog[open] .dialog-foot .btn.primary');
await page.waitForFunction(() => !document.querySelector('dialog[open]'));
console.log('guide remembered as seen:', await page.evaluate(() => localStorage.getItem('familytree.guide.seen')));
const type = async (id, text) => { await page.click(`#${id}`); await page.type(`#${id}`, text); };

await page.waitForSelector('.welcome'); await shot('1-welcome');
await clickText('button', 'Start a new family tree');
await page.waitForSelector('.search input'); await shot('2-empty-people');

// Add a person
await clickText('button', 'Add a person');
await page.waitForSelector('dialog[open] #given');
await type('given', 'John Henry'); await type('surname', 'Smith');
await page.click('input[name=sex][type=radio]'); // male
await type('bdate', '12 Mar 1890'); await type('bplace', 'Boston, Massachusetts');
await new Promise(r => setTimeout(r, 400)); await shot('3-add-person-dialog');
await clickText('dialog[open] .dialog-foot button', 'Add');
await page.waitForSelector('.person-head'); await shot('4-person-page');

// Add mother via picker
await clickText('button', 'Add mother');
await page.waitForSelector('dialog[open] #given');
await type('given', 'Mary'); await type('surname', 'Smith'); await type('maiden', 'Jones');
await clickText('dialog[open] .dialog-foot button', 'Add');
await page.waitForFunction(() => !document.querySelector('dialog[open]'));
// Add spouse and child
await clickText('button', 'Add spouse'); await page.waitForSelector('dialog[open] #given');
await type('given', 'Elizabeth'); await type('surname', 'Brown');
await clickText('dialog[open] .dialog-foot button', 'Add');
await page.waitForFunction(() => !document.querySelector('dialog[open]'));
await clickText('button', 'Add child'); await page.waitForSelector('dialog[open] #given');
await type('given', 'Robert'); await type('bdate', '1960');
await clickText('dialog[open] .dialog-foot button', 'Add');
await page.waitForFunction(() => !document.querySelector('dialog[open]'));
// Add a fact
await clickText('button', 'Add a fact'); await page.waitForSelector('dialog[open] #kind');
await page.select('#kind', 'occupation'); await type('fdesc', 'Carpenter'); await type('fdate', 'about 1915');
await clickText('dialog[open] .dialog-foot button', 'Save');
await page.waitForFunction(() => !document.querySelector('dialog[open]'));
await new Promise(r => setTimeout(r, 300));
await shot('5-person-with-family');
// Cite a source for the occupation fact: there are no sources yet, so the dialog offers a new one
await clickText('.facts .cite-add', 'Add a source'); await page.waitForSelector('dialog[open] #s-title');
console.log('citation dialog title:', await page.$eval('dialog[open] h2', e => e.textContent));
await type('s-title', '1910 US Census'); await type('s-author', 'US Census Bureau'); await type('c-page', 'sheet 4, line 12'); await type('c-quote', 'John Smith, carpenter');
await page.select('#c-quality', '3');
await clickText('dialog[open] .dialog-foot button', 'Save');
await page.waitForFunction(() => !document.querySelector('dialog[open]'));
await page.waitForSelector('.facts .cite-line');
console.log('citation under fact:', await page.$eval('.facts .cite-line', e => e.textContent));
await page.$eval('.facts', e => e.scrollIntoView({ block: 'center' }));
await shot('5a-fact-with-source');
// Second citation picks the existing source from the list
await clickText('.general-sources .cite-add', 'Add a source'); await page.waitForSelector('dialog[open] #c-source');
console.log('source options:', await page.$$eval('dialog[open] #c-source option', els => els.map(e => e.textContent)));
await clickText('dialog[open] .dialog-foot button', 'Cancel');
await page.waitForFunction(() => !document.querySelector('dialog[open]'));
await page.$eval('.person-head', e => e.scrollIntoView());
// Web links under the name: add one, open it (goes to the opener plugin), see the typed kind
// Update banner: mock says 0.2.0 exists; Skip hides it and is remembered
await page.waitForSelector('.update-banner');
console.log('update banner:', await page.$eval('.update-banner span', e => e.textContent));
await shot('0b-update-banner');
console.log('version tag:', await page.$eval('.version-tag', e => e.textContent));
await page.click('.version-tag'); await page.waitForSelector('dialog[open] .update-settings');
console.log('guide opened at:', await page.$eval('dialog[open] h2, dialog[open] .dialog-title', e => e.textContent).catch(() => '?'));
await shot('0c-version-guide');
await page.keyboard.press('Escape'); await page.waitForSelector('dialog[open]', { hidden: true });
await clickText('.update-banner .btn', 'Skip this version');
await page.waitForSelector('.update-banner', { hidden: true });
console.log('skipped version:', await page.evaluate(() => window.__MOCK_STATE__.settings.skip_version));
await clickText('.links .cite-add', 'Add a web link'); await page.waitForSelector('dialog[open] #l-url');
await type('l-url', 'www.findagrave.com/memorial/555');
await clickText('dialog[open] .dialog-foot button', 'Add');
await page.waitForSelector('.link-chip.findagrave');
console.log('link chip:', await page.$eval('.link-chip', e => e.textContent));
await page.click('.link-chip .link-open');
console.log('opened in browser:', await page.evaluate(() => window.__MOCK_STATE__.opened));
await shot('5b-links');

// Click the big circle to set a profile photo directly
await page.click('.avatar-btn'); await page.waitForSelector('.person-head .avatar.has-photo img');
console.log('circle click set profile photo:', !!(await page.$('.photo-thumb.profile')));
await shot('4a-profile-via-circle');
// Photos: add two more, open the viewer, caption one, make it the profile photo
await clickText('button', 'Add photos'); await page.waitForFunction(() => document.querySelectorAll('.photo-thumb').length >= 3);
console.log('photos:', await page.$$eval('.photo-thumb', els => els.length));
await (await page.$$('.photo-thumb'))[1].click(); await page.waitForSelector('dialog[open] .viewer img');
await type('pcap', 'Wedding day'); await type('pdate', 'Jun 1912');
await new Promise(r => setTimeout(r, 700));
await clickText('dialog[open] button', 'Use as profile photo'); await new Promise(r => setTimeout(r, 300));
await shot('4b-photo-viewer');
await clickText('dialog[open] .dialog-foot button', 'Done');
await page.waitForFunction(() => !document.querySelector('dialog[open]'));
await page.waitForSelector('.person-head .avatar img');
console.log('profile avatar shows photo:', !!(await page.$('.person-head .avatar.has-photo img')));
console.log('caption shown:', await page.$eval('.photo-thumb .photo-caption', e => e.textContent));
await shot('4c-person-with-photos');

// Home person: set from the person page, shown as a tag in the family view
await clickText('.person-head .btn', 'Make home person');
await page.waitForFunction(() => [...document.querySelectorAll('.person-head .btn')].some(b => b.textContent.trim() === 'Home person'));
console.log('home set, tree info:', await page.evaluate(() => window.__MOCK_STATE__.home));
// Family view: John left, Elizabeth right, Robert below; click Robert to move down, click a parent to move up
await clickText('.toolbar .btn', 'Family'); await page.waitForSelector('.family-couple');
console.log('family cards:', await page.$$eval('.family-card h2', es => es.map(e => e.textContent)));
console.log('home tag on:', await page.$$eval('.family-card h2 .home-tag', es => es.map(e => e.closest('h2').textContent)));
console.log('family parents:', await page.$$eval('.family-parents', es => es.map(e => e.textContent.trim())));
console.log('family children:', await page.$$eval('.family-child .child-name', es => es.map(e => e.textContent)));
await shot('5a-family');
await page.click('.family-child');
await page.waitForFunction(() => document.querySelector('.family-card h2')?.textContent.includes('Robert'));
console.log('after child click:', await page.$$eval('.family-card h2', es => es.map(e => e.textContent)));
await page.click('.family-parents .parent');
await page.waitForFunction(() => document.querySelector('.family-card h2')?.textContent.includes('John'));
console.log('after parent click:', await page.$$eval('.family-card h2', es => es.map(e => e.textContent)));
console.log('child ages:', await page.$$eval('.family-child .child-dates', es => es.map(e => e.textContent)));
console.log('card ages:', await page.$$eval('.family-dates', es => es.map(e => e.textContent)));
// Printing: the family group sheet previews as a white sheet; Print… asks the backend for the dialog
await clickText('.family-tools .btn', 'Print family sheet'); await page.waitForSelector('.sheet .fgs-children td');
console.log('sheet blocks:', await page.$$eval('.sheet h2', es => es.map(e => e.textContent.trim())));
console.log('sheet children:', await page.$$eval('.fgs-children tbody tr', es => es.map(e => e.textContent.replace(/\s+/g, ' ').trim())));
await shot('5d-print-family');
await clickText('.print-bar .btn', 'Print'); console.log('print requested:', await page.evaluate(() => window.__MOCK_STATE__.printed));
await page.emulateMediaType('print'); await page.pdf({ path: `${out}/5d-print-family.pdf`, format: 'Letter', printBackground: true }); await page.emulateMediaType('screen');
await clickText('.print-bar .btn', 'Back'); await page.waitForSelector('.family-couple');
await clickText('.toolbar .btn', 'Tree');
// Tree view centered on John, then re-center on Robert (child) by clicking his box
await clickText('.toolbar button', 'Tree'); await page.waitForSelector('.tree-svg');
await page.waitForSelector('.tree-box image'); await new Promise(r => setTimeout(r, 300)); await shot('5b-tree-john');
console.log('tree boxes:', await page.$$eval('.tree-box .name', els => els.map(e => e.textContent)));
await clickText('.tree-box', 'Robert'); await new Promise(r => setTimeout(r, 300)); await shot('5c-tree-robert');
console.log('tree centered on:', await page.$eval('.tree-bar strong', e => e.textContent));
await clickText('.tree-bar .btn', 'Print chart'); await page.waitForSelector('.ped-chart');
console.log('pedigree boxes:', await page.$$eval('.ped-box', es => es.length), '| named:', await page.$$eval('.ped-box:not(.nobody) .name', es => es.map(e => e.textContent)));
await shot('5e-print-pedigree');
await page.emulateMediaType('print'); await page.pdf({ path: `${out}/5e-print-pedigree.pdf`, format: 'Letter', printBackground: true }); await page.emulateMediaType('screen');
await clickText('.print-bar .btn', 'Back'); await page.waitForSelector('.tree-svg'); await page.waitForSelector('.tree-box.focus');
await clickText('.tree-box.focus', 'Robert'); await page.waitForSelector('.person-head'); // focus box opens details
console.log('opened:', await page.$eval('.person-head h1', e => e.textContent));

// Back to people list; set Mary's photo from the list circle
await clickText('.toolbar button', 'People'); await page.waitForSelector('.people');
const maryRow = await page.evaluateHandle(() => [...document.querySelectorAll('.person-row')].find(r => r.textContent.includes('Mary Smith')));
await (await maryRow.asElement().$('.avatar-btn')).click();
await page.waitForFunction(() => [...document.querySelectorAll('.person-row')].find(r => r.textContent.includes('Mary Smith'))?.querySelector('.avatar.has-photo img'));
console.log('list circle set Mary photo: true');
await shot('6-people-list');
// GEDCOM import into this tree
await clickText('.search button', 'Import'); await page.waitForSelector('dialog[open]');
console.log('import confirm:', await page.$eval('dialog[open] .dialog-body', e => e.textContent.slice(0, 60)));
await clickText('dialog[open] .dialog-foot button', 'Import');
await page.waitForFunction(() => document.querySelector('.import-progress .recent'));
console.log('recent spotted:', await page.$$eval('.import-progress .recent li', els => els.map(e => e.textContent)));
await shot('6a0-import-scanning');
await page.waitForFunction(() => document.querySelector('.import-progress .warn'));
console.log('import progress:', await page.$eval('.import-progress', e => e.querySelector('.phase').textContent + ' | ' + e.querySelector('.detail').textContent));
await shot('6a-import-progress');
await page.waitForFunction(() => document.querySelector('dialog[open] .report'));
await page.click('dialog[open] .photo-list summary');
await shot('6b-import-report');
console.log('report photo lists:', await page.$$eval('dialog[open] .photo-list summary', els => els.map(e => e.textContent)));
await clickText('dialog[open] .dialog-foot button', 'Look for the missing photos');
await page.waitForFunction(() => [...document.querySelectorAll('dialog[open] h2')].some(h => h.textContent === 'Look for the missing photos'));
await shot('6e-look-elsewhere');
await clickText('dialog[open] .dialog-foot button', 'Choose a folder');
await page.waitForFunction(() => [...document.querySelectorAll('dialog[open] h2')].some(h => h.textContent === 'Search finished'));
console.log('search result:', await page.$eval('dialog[open] .report > p', e => e.textContent));
await shot('6f-search-result');
await clickText('dialog[open] .dialog-foot button', 'Done');
await page.waitForFunction(() => [...document.querySelectorAll('dialog[open] h2')].some(h => h.textContent === 'Import finished'));
console.log('back on import report, photos row:', await page.$$eval('dialog[open] .facts tr', rows => rows.map(r => r.textContent).find(t => t.startsWith('Photos'))));
await clickText('dialog[open] .dialog-foot button', 'Done');
await page.waitForFunction(() => document.querySelectorAll('.person-row').length === 7);
console.log('people after import:', await page.$$eval('.person-row .name', els => els.length));
console.log('missing button:', await page.$$eval('.list-tools .btn', els => els.map(e => e.textContent)));
// Missing photos are listed on the person's page with the original path; pick one by hand
await clickText('.person-row .person-open', 'Imported Spouse');
await page.waitForSelector('.missing-photos');
console.log('missing on person page:', await page.$$eval('.missing-photos li .file strong', els => els.map(e => e.textContent)));
await page.$eval('.missing-photos', e => e.scrollIntoView({ block: 'center' }));
await shot('6g-missing-on-person');
await clickText('.missing-photos li .btn', 'Find this file');
await page.waitForFunction(() => !document.querySelector('.missing-photos'));
console.log('after hand-pick, missing block gone:', !(await page.$('.missing-photos')));
// Sources screen: the typed one and the imported one, with where each is used
await clickText('.toolbar .btn', 'Sources'); await page.waitForSelector('.sources-rows li');
console.log('sources:', await page.$$eval('.sources-rows .name', els => els.map(e => e.textContent)));
await shot('9-sources');
await clickText('.sources-rows .source-open', '1910 US Census'); await page.waitForSelector('dialog[open] .uses li');
console.log('used for:', await page.$$eval('dialog[open] .uses li', els => els.map(e => e.textContent)));
await shot('9a-source-detail');
await clickText('dialog[open] .uses .btn.link', 'John'); await page.waitForSelector('.person-head');
console.log('jumped from source to:', await page.$eval('.person-head h1', e => e.textContent));
// Export
await clickText('.toolbar .btn', 'People'); await page.waitForSelector('.person-row');
await clickText('.search .btn', 'Export'); await page.waitForSelector('dialog[open] .check-row');
await shot('9b-export-confirm');
await clickText('dialog[open] .dialog-foot .btn', 'Choose where to save');
await page.waitForFunction(() => document.querySelector('dialog[open] .export-report'));
console.log('export report:', await page.$$eval('dialog[open] .export-report td', els => els.map(e => e.textContent)));
await shot('9c-export-done');
await clickText('dialog[open] .dialog-foot .btn', 'Done');
await page.waitForFunction(() => !document.querySelector('dialog[open]'));
await clickText('.toolbar .btn', 'People');
await page.waitForSelector('.person-row');
await clickText('.list-tools .btn', 'Last import report'); await page.waitForSelector('dialog[open] .report');
console.log('reopened report title:', await page.$eval('dialog[open] h2, dialog[open] .dialog-head', e => e.textContent.slice(0, 40)));
await clickText('dialog[open] .dialog-foot button', 'Done');
await page.waitForFunction(() => !document.querySelector('dialog[open]'));

// Research: strip on a person, dismiss with note, To find out screen, jump to a gap
await clickText('.person-row .person-open', 'Robert Smith');
await page.waitForSelector('.research-strip');
console.log('robert gaps:', await page.$$eval('.research-strip .gap-fill', els => els.map(e => e.textContent)));
await page.click('.research-strip .gap .gap-x'); await page.waitForSelector('dialog[open] #dnote');
await page.type('dialog[open] #dnote', 'Checked the parish register, nothing.');
await clickText('dialog[open] .dialog-foot button', "Mark as couldn't find");
await page.waitForFunction(() => document.querySelector('.research-strip .btn.link')?.textContent.includes("couldn't find"));
await shot('6d-person-strip');
console.log('robert gaps after dismiss:', await page.$$eval('.research-strip .gap-fill', els => els.map(e => e.textContent)));
await page.type('textarea.notes.short', 'Try the county office next.');
await clickText('.toolbar .btn', 'To find out');
await page.waitForSelector('.research-rows');
await page.hover('.filters .hint-btn');
await page.waitForFunction(() => getComputedStyle(document.querySelector('.hint-bubble')).display === 'block');
console.log('hint bubble on hover:', await page.$eval('.hint-bubble', e => e.textContent.slice(0, 40)));
await shot('6c-to-find-out');
await page.mouse.move(5, 5);
console.log('research head:', await page.$eval('.research-head .muted', e => e.textContent));
await page.select('.research .filters select', 'burial_place');
console.log('burial-only rows:', await page.$$eval('.research-rows li .name', els => els.map(e => e.textContent)));
await clickText('.research-rows .gap-fill', 'Burial place');
await page.waitForSelector('dialog[open] #kind');
console.log('jumped to fact dialog with kind:', await page.$eval('dialog[open] #kind', e => e.value));
await page.type('dialog[open] #fplace', 'Oak Hill Cemetery');
await clickText('dialog[open] .dialog-foot button', 'Save');
await page.waitForFunction(() => !document.querySelector('dialog[open]'));
console.log('gaps after burial saved:', await page.$$eval('.research-strip .gap-fill', els => els.map(e => e.textContent)));
await clickText('.toolbar .btn', 'People');
await page.waitForSelector('.person-row');

// Search
await page.type('.search input', 'eliz'); await new Promise(r => setTimeout(r, 200));
const names = await page.$$eval('.people .name', els => els.map(e => e.textContent));
console.log('search results:', names);
// Error toast path: create person with no name
await page.click('.search input', { clickCount: 3 }); await page.keyboard.press('Backspace');
await clickText('button', 'Add a person'); await page.waitForSelector('dialog[open] #given');
await clickText('dialog[open] .dialog-foot button', 'Add');
await page.waitForSelector('.toast.error'); await shot('7-validation-toast');
console.log('toast:', await page.$eval('.toast', e => e.textContent));
await page.keyboard.press('Escape');
// Zoom
await page.click('.toolbar button[aria-label="Larger text"]'); await page.click('.toolbar button[aria-label="Larger text"]');
console.log('font-size after zoom:', await page.evaluate(() => document.documentElement.style.fontSize));
await shot('8-zoomed-list');

console.log('people in mock:', await page.evaluate(() => window.__MOCK_STATE__.people.map(p => p.given_names + ' ' + p.surname)));
console.log('console errors:', errors);
await browser.close();
process.exit(errors.length ? 1 : 0);
