// Fake Tauri bridge so the UI can run in a plain browser for smoke tests.
(() => {
  let nextId = 1;
  const state = { tree: null, people: [], events: [], families: [], settings: { recent_files: ['/Users/test/Documents/Family Tree/Our Family.ftree', '/Users/test/Desktop/Old copy.ftree'], last_opened: null, text_zoom: 1.0, check_updates: true, skip_version: '' } };
  const now = () => new Date().toISOString();
  // Year-only sort key, like the backend's YYYYMMDD with unknown month and day.
  const sortKey = (text) => { const m = /(\d{4})/.exec(text ?? ''); return m ? Number(m[1]) * 10000 : null; };
  const summary = (p) => {
    const b = state.events.find(e => e.owner_type === 'person' && e.owner_id === p.id && e.kind === 'birth');
    const d = state.events.find(e => e.owner_type === 'person' && e.owner_id === p.id && e.kind === 'death');
    return { id: p.id, given_names: p.given_names, surname: p.surname, sex: p.sex, is_living: p.is_living, profile_media_id: p.profile_media_id ?? null,
      birth_display: b?.date_text ?? '', birth_sort: sortKey(b?.date_text), death_display: d?.date_text ?? '', death_sort: sortKey(d?.date_text) };
  };
  const fam = (f) => ({ id: f.id, partner1: f.p1 ? summary(state.people.find(p => p.id === f.p1)) : null, partner2: f.p2 ? summary(state.people.find(p => p.id === f.p2)) : null,
    children: f.children.map(cid => ({ person: summary(state.people.find(p => p.id === cid)), relationship: 'biological', sort_order: 0 })), events: state.events.filter(e => e.owner_type === 'family' && e.owner_id === f.id), notes: '' });
  const ITEMS = [['birth_date','Birth date'],['birth_place','Birth place'],['death_date','Death date'],['death_place','Death place'],['burial_place','Burial place'],['father','Father'],['mother','Mother'],['marriage_date','Marriage date'],['marriage_place','Marriage place'],['photo','Photo']];
  state.dismissals = []; state.researchItems = ITEMS.map(i => i[0]);
  const gapsFor = (p) => {
    const ev = (k) => state.events.find(e => e.owner_type === 'person' && e.owner_id === p.id && e.kind === k);
    const on = (k) => state.researchItems.includes(k);
    const out = [];
    const push = (key, family_id = null) => { if (state.dismissals.some(d => d.person_id === p.id && d.key === key)) return; const item = key.split(':')[0]; out.push({ person_id: p.id, key, item, label: ITEMS.find(i => i[0] === item)[1], family_id }); };
    const b = ev('birth'); if (on('birth_date') && !b?.date_text) push('birth_date'); if (on('birth_place') && !b?.place) push('birth_place');
    if (!p.is_living) { const d = ev('death'); if (on('death_date') && !d?.date_text) push('death_date'); if (on('death_place') && !d?.place) push('death_place'); if (on('burial_place') && !ev('burial')?.place) push('burial_place'); }
    const pf = state.families.find(f => f.children.includes(p.id));
    const sexOf = (id) => state.people.find(q => q.id === id)?.sex;
    const n = pf ? [pf.p1, pf.p2].filter(Boolean).length : 0;
    if (on('father') && n < 2 && !(pf && [pf.p1, pf.p2].some(x => sexOf(x) === 'male'))) push('father');
    if (on('mother') && n < 2 && !(pf && [pf.p1, pf.p2].some(x => sexOf(x) === 'female'))) push('mother');
    state.families.filter(f => f.p1 === p.id && f.p2).forEach(f => { const m = state.events.find(e => e.owner_type === 'family' && e.owner_id === f.id && e.kind === 'marriage'); if (on('marriage_date') && !m?.date_text) push('marriage_date:' + f.id, f.id); if (on('marriage_place') && !m?.place) push('marriage_place:' + f.id, f.id); });
    if (on('photo') && !(state.links ?? []).some(l => l.owner_type === 'person' && l.owner_id === p.id)) push('photo');
    return out;
  };
  const researchFor = (id) => ({ gaps: gapsFor(state.people.find(p => p.id === id)), dismissed: state.dismissals.filter(d => d.person_id === id).map(d => ({ key: d.key, label: ITEMS.find(i => i[0] === d.key.split(':')[0])[1], note: d.note, created_at: now() })) });
  state.sources = []; state.citations = []; state.links = []; state.opened = [];
  const kindOf = (u) => u.includes('findagrave.com') ? 'findagrave' : u.includes('familysearch.org') ? 'familysearch' : 'web';
  const sourceOut = (s) => ({ ...s, citation_count: state.citations.filter(c => c.source_id === s.id).length });
  const citationOut = (c) => ({ ...c, source_title: state.sources.find(s => s.id === c.source_id)?.title ?? '' });
  const famOf = (id) => state.families.find(f => f.id === id);
  const citationsFor = (id) => state.citations.filter(c =>
    (c.owner_type === 'person' && c.owner_id === id) ||
    (c.owner_type === 'family' && (famOf(c.owner_id)?.p1 === id || famOf(c.owner_id)?.p2 === id)) ||
    (c.owner_type === 'event' && state.events.some(e => e.id === c.owner_id && ((e.owner_type === 'person' && e.owner_id === id) || (e.owner_type === 'family' && (famOf(e.owner_id)?.p1 === id || famOf(e.owner_id)?.p2 === id)))))
  ).map(citationOut);
  const personName = (id) => { const p = state.people.find(p => p.id === id); return p ? `${p.given_names} ${p.surname}`.trim() : ''; };
  const useOf = (c) => {
    if (c.owner_type === 'person') return { citation_id: c.id, person_id: c.owner_id, person_name: personName(c.owner_id), what: 'Person', page: c.page };
    if (c.owner_type === 'family') { const f = famOf(c.owner_id); return { citation_id: c.id, person_id: f?.p1 ?? null, person_name: [f?.p1, f?.p2].filter(Boolean).map(personName).join(' & '), what: 'Family', page: c.page }; }
    const e = state.events.find(e => e.id === c.owner_id); const what = e ? (e.kind === 'custom' ? e.label : e.kind[0].toUpperCase() + e.kind.slice(1)) : 'Fact';
    if (e?.owner_type === 'person') return { citation_id: c.id, person_id: e.owner_id, person_name: personName(e.owner_id), what, page: c.page };
    const f = e ? famOf(e.owner_id) : null; return { citation_id: c.id, person_id: f?.p1 ?? null, person_name: [f?.p1, f?.p2].filter(Boolean).map(personName).join(' & '), what, page: c.page };
  };
  const detail = (id) => {
    const person = state.people.find(p => p.id === id && !p.deleted);
    if (!person) throw 'That person is no longer in the tree.';
    return { person, events: state.events.filter(e => e.owner_type === 'person' && e.owner_id === id), citations: citationsFor(id), links: state.links.filter(l => l.person_id === id),
      parent_families: state.families.filter(f => f.children.includes(id)).map(fam),
      families: state.families.filter(f => f.p1 === id || f.p2 === id).map(fam), research: researchFor(id),
      missing_photos: (state.missingList ?? []).filter(m => m.person_id === id) };
  };
  const addEvent = (owner_type, owner_id, input) => {
    const e = { id: nextId++, owner_type, owner_id, kind: input.kind, label: input.label ?? '', date_text: input.date_text ?? '', date_qualifier: 'exact', date_sort: null, date_sort_end: null,
      date_display: input.date_text ?? '', place: input.place ?? '', description: input.description ?? '', notes: input.notes ?? '', sort_order: 0 };
    state.events.push(e); return e;
  };
  const createPerson = (input) => {
    if (!input.given_names.trim() && !input.surname.trim()) throw 'Please enter at least a first name or a surname.';
    const p = { id: nextId++, given_names: input.given_names, surname: input.surname, title: input.title ?? '', maiden_name: input.maiden_name ?? '', nickname: input.nickname ?? '', sex: input.sex, is_living: input.is_living, profile_media_id: null, notes: input.notes ?? '', research_notes: '', created_at: now(), updated_at: now() };
    state.people.push(p);
    if (input.birth_date || input.birth_place) addEvent('person', p.id, { kind: 'birth', date_text: input.birth_date, place: input.birth_place });
    if (!input.is_living && (input.death_date || input.death_place)) addEvent('person', p.id, { kind: 'death', date_text: input.death_date, place: input.death_place });
    return p;
  };
  const resolve = (ref) => ref.kind === 'existing' ? ref.id : createPerson(ref.person).id;
  const treeInfo = () => { if (!state.tree) return null; const alive = state.people.filter(p => !p.deleted); const home = alive.find(p => p.id === state.home) ? state.home : null; const withFamily = alive.find(p => state.families.some(f => f.p1 === p.id || f.p2 === p.id)); const last = alive.find(p => p.id === state.lastViewed); return { ...state.tree, people_count: alive.length, home_person: home, start_person: home ?? last?.id ?? withFamily?.id ?? alive[0]?.id ?? null }; };
  // 1x1 PNG (tan) so <img> elements have something real to render.
  const PNG = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADgQF/ZBqZ2gAAAABJRU5ErkJggg=='), c => c.charCodeAt(0));
  state.media = []; state.links = [];
  const mediaInfo = (m) => ({ id: m.id, caption: m.caption, date_text: m.date_text, date_display: m.date_text, width: 800, height: 600, mime: 'image/jpeg', created_at: now() });
  const handlers = {
    'plugin:dialog|save': ({ options }) => (options?.filters?.[0]?.name === 'JPEG photo' ? '/Users/test/Desktop/copy.jpg' : options?.filters?.[0]?.name === 'GEDCOM family file' ? '/Users/test/Documents/Family Tree/Our Family.ged' : '/Users/test/Documents/Family Tree/Our Family.ftree'),
    'plugin:dialog|open': ({ options }) => (options?.directory ? '/Volumes/Share/OurTree Media' : options?.filters?.[0]?.name === 'Photos' ? ['/Users/test/Pictures/a.jpg', '/Users/test/Pictures/b.heic'] : options?.filters?.[0]?.name === 'GEDCOM family file' ? '/Users/test/Desktop/old-tree.ged' : null),
    preview_gedcom: ({ path }) => ({ people: 3, families: 1, photos: 0, file_name: path.split('/').pop() }),
    control_import: () => {},
    last_import_report: () => state.lastReport ?? null,
    missing_photo_count: () => state.missing ?? 0,
    find_missing_photos: async ({ mediaDir }) => { const wait = (ms) => new Promise(r => setTimeout(r, ms)); await wait(60); emit('import-progress', { phase: 'matching', done: 0, total: 2, detail: 'Found 1 of 2 missing photos.', matched: 1, spotted: 1, recent: [] }); await wait(200); state.missing = 1; state.missingList = (state.missingList ?? []).filter(m => !m.file.toLowerCase().endsWith('wedding.jpg')); const found = [{ person: 'Imported Spouse', file: mediaDir + '/wedding.jpg', reason: '' }]; if (state.lastReport) { state.lastReport = { ...state.lastReport, photos_added: state.lastReport.photos_added + 1, photos_missing: state.lastReport.photos_missing - 1, photos_not_found: state.lastReport.photos_not_found.filter(p => !p.file.toLowerCase().endsWith('wedding.jpg')), photos_found: [...state.lastReport.photos_found, { ...found[0], reason: 'found later in ' + mediaDir }] }; } return { folder: mediaDir, found, not_found: [{ person: 'Imported Spouse', file: 'Z:\\Media\\house.heic', reason: 'not found' }], remaining: 1 }; },
    give_up_missing_photos: () => { state.missing = 0; state.missingList = []; },
    resolve_missing_photo: ({ id, path }) => { const m = (state.missingList ?? []).find(x => x.id === id); state.missingList = state.missingList.filter(x => x.id !== id); state.missing = state.missingList.length; const mm = { id: nextId++, caption: '', date_text: '', path }; state.media.push(mm); state.links.push({ media_id: mm.id, owner_type: 'person', owner_id: m.person_id }); const p = state.people.find(p => p.id === m.person_id); if (!p.profile_media_id) p.profile_media_id = mm.id; return detail(m.person_id); },
    dismiss_missing_photo: ({ id }) => { const m = state.missingList.find(x => x.id === id); state.missingList = state.missingList.filter(x => x.id !== id); state.missing = state.missingList.length; return detail(m.person_id); },
    save_text_file: ({ dest, text }) => { state.savedText = { dest, text }; },
    import_gedcom: async () => { const wait = (ms) => new Promise(r => setTimeout(r, ms)); await wait(60); emit('import-progress', { phase: 'indexing', done: 120, total: 10, detail: '120 files in 10 folders — spotted 3 of 4 photos so far — in Pictures', matched: null, spotted: 3, recent: ['Pictures/grandpa.jpg', 'Pictures/Old/wedding.jpg', 'Scans/house.jpg'] }); await wait(60); emit('import-progress', { phase: 'people', done: 1, total: 3, detail: 'Adding people: 1 of 3', matched: null, spotted: 0, recent: [] }); await wait(60); emit('import-progress', { phase: 'matching', done: 0, total: 4, detail: 'None of the 4 photos were found.', matched: 0, spotted: 0, recent: [] }); await wait(400); const a = createPerson({ given_names: 'Imported', surname: 'Ancestor', sex: 'male', is_living: false }); const src = { id: nextId++, title: 'Imported 1900 Census', author: 'US Census Bureau', publication: '', repository: '', notes: '' }; state.sources.push(src); state.citations.push({ id: nextId++, source_id: src.id, owner_type: 'person', owner_id: a.id, page: 'sheet 7', quality: 3, quote: '', date_text: '', notes: '' }); state.links.push({ id: nextId++, person_id: a.id, kind: 'findagrave', label: 'Find a Grave', url: 'https://www.findagrave.com/memorial/12345' }); const b = createPerson({ given_names: 'Imported', surname: 'Spouse', sex: 'female', is_living: false }); const c = createPerson({ given_names: 'Imported', surname: 'Child', sex: 'unknown', is_living: true }); state.families.push({ id: nextId++, p1: a.id, p2: b.id, children: [c.id] }); state.missing = 2; state.missingList = [{ id: nextId++, person_id: b.id, person_name: 'Imported Spouse', file: 'Z:\\Media\\wedding.jpg', is_primary: true }, { id: nextId++, person_id: b.id, person_name: 'Imported Spouse', file: 'Z:\\Media\\house.heic', is_primary: false }]; return state.lastReport = { when: new Date().toISOString(), file_name: 'old-tree.ged', people: 3, families: 1, events: 2, notes: 1, photos_added: 2, photos_deduplicated: 1, photos_missing: 2, photos_found: [{ person: 'Imported Ancestor', file: '/Volumes/Share/Media/grandpa.jpg', reason: '2 identical copies in the folder' }, { person: 'Imported Child', file: '/Volumes/Share/Media/Old/grandpa (1).jpg', reason: 'same picture as one already stored, linked instead of copied' }], photos_not_found: [{ person: 'Imported Spouse', file: 'Z:\\Media\\wedding.jpg', reason: 'not found' }, { person: 'Imported Spouse', file: 'Z:\\Media\\house.heic', reason: 'could not be read: HEIC needs macOS' }], sources_skipped: 0, sources: 1, citations: 1, links: 1, sources: 1, citations: 1, links: 1, warnings: ['Family F9 has children but no parents; its 1 children were left unlinked.'] }; },
    add_photos: ({ ownerType, ownerId, paths }) => { const added = paths.map(p => { const m = { id: nextId++, caption: '', date_text: '', path: p }; state.media.push(m); state.links.push({ media_id: m.id, owner_type: ownerType, owner_id: ownerId }); return mediaInfo(m); }); return { added, failed: [] }; },
    list_media: ({ ownerType, ownerId }) => state.links.filter(l => l.owner_type === ownerType && l.owner_id === ownerId).map(l => mediaInfo(state.media.find(m => m.id === l.media_id))),
    media_bytes: () => PNG.buffer.slice(0),
    update_media: ({ id, caption, dateText }) => { const m = state.media.find(m => m.id === id); m.caption = caption; m.date_text = dateText; return mediaInfo(m); },
    unlink_media: ({ id, ownerType, ownerId }) => { state.links = state.links.filter(l => !(l.media_id === id && l.owner_type === ownerType && l.owner_id === ownerId)); state.people.forEach(p => { if (p.profile_media_id === id) p.profile_media_id = null; }); return null; },
    restore_media: ({ id, ownerType, ownerId }) => (state.links.push({ media_id: id, owner_type: ownerType, owner_id: ownerId }), null),
    set_profile_photo: ({ personId, mediaId }) => (state.people.find(p => p.id === personId).profile_media_id = mediaId, null),
    export_media: () => null,
    app_settings: () => state.settings,
    set_home_person: ({ id }) => { state.home = id; return treeInfo(); },
    note_viewed: ({ id }) => { state.lastViewed = id; return null; },
    app_info: () => ({ version: '0.1.0', releases_page: 'https://example.test/releases' }),
    print_page: () => { state.printed = (state.printed ?? 0) + 1; return null; },
    check_for_updates: ({ force }) => (!force && state.settings.skip_version === '0.2.0') ? null : { current: '0.1.0', latest: '0.2.0', page_url: 'https://example.test/releases/tag/v0.2.0', download_url: 'https://example.test/Family-Tree-0.2.0.dmg', notes: 'Search fixed.', published: '2026-12-24T10:00:00Z' },
    skip_update: ({ version }) => (state.settings.skip_version = version, state.settings),
    set_check_updates: ({ enabled }) => (state.settings.check_updates = enabled, state.settings),
    'plugin:opener|open_url': ({ url }) => { state.opened.push(url); return null; },
    'plugin:opener|reveal_item_in_dir': ({ paths }) => { (state.revealed ??= []).push(...paths); return null; },
    add_link: ({ personId, url, label }) => { let u = url.trim(); if (!u) throw 'Please paste the web address.'; if (!u.includes('://')) u = 'https://' + u; if (!state.links.some(l => l.person_id === personId && l.url === u)) state.links.push({ id: nextId++, person_id: personId, kind: kindOf(u), label: label ?? '', url: u }); return detail(personId); },
    delete_link: ({ id }) => { const l = state.links.find(l => l.id === id); state.links = state.links.filter(x => x.id !== id); return detail(l.person_id); },
    list_sources: ({ query }) => state.sources.filter(s => !query || s.title.toLowerCase().includes(query.toLowerCase())).map(sourceOut),
    get_source: ({ id }) => ({ source: sourceOut(state.sources.find(s => s.id === id)), uses: state.citations.filter(c => c.source_id === id).map(useOf) }),
    create_source: ({ input }) => { if (!input.title.trim()) throw 'Please give the source a title.'; const s = { id: nextId++, title: input.title.trim(), author: input.author ?? '', publication: input.publication ?? '', repository: input.repository ?? '', notes: input.notes ?? '' }; state.sources.push(s); return sourceOut(s); },
    update_source: ({ id, input }) => { if (!input.title.trim()) throw 'Please give the source a title.'; const s = state.sources.find(s => s.id === id); Object.assign(s, input); return sourceOut(s); },
    delete_source: ({ id }) => { const n = state.citations.filter(c => c.source_id === id).length; state.citations = state.citations.filter(c => c.source_id !== id); state.sources = state.sources.filter(s => s.id !== id); return n; },
    add_citation: ({ ownerType, ownerId, input }) => { const c = { id: nextId++, source_id: input.source_id, owner_type: ownerType, owner_id: ownerId, page: input.page ?? '', quality: input.quality ?? null, quote: input.quote ?? '', date_text: input.date_text ?? '', notes: input.notes ?? '' }; state.citations.push(c); return citationOut(c); },
    update_citation: ({ id, input }) => { const c = state.citations.find(c => c.id === id); Object.assign(c, input); return citationOut(c); },
    delete_citation: ({ id }) => { state.citations = state.citations.filter(c => c.id !== id); return null; },
    export_gedcom: ({ path, includePhotos }) => ({ path, people: state.people.filter(p => !p.deleted).length, families: state.families.length, events: state.events.length, notes: 1, sources: state.sources.length, citations: state.citations.length, photos: includePhotos ? state.media.length : 0, links: state.links.length, media_folder: includePhotos && state.media.length ? path.replace(/\.ged$/, ' media') : null }),
    recent_trees: () => state.settings.recent_files.map((path, i) => ({ path, name: path.split('/').pop().replace('.ftree', ''), people_count: i === 0 ? 3612 : null, modified_secs: i === 0 ? Math.floor(Date.now() / 1000) - 86400 : null, exists: i === 0 })),
    set_text_zoom: ({ zoom }) => (state.settings.text_zoom = zoom, state.settings),
    default_tree_dir: () => '/Users/test/Documents/Family Tree',
    new_tree: ({ path }) => (state.tree = { path, name: path.split('/').pop().replace('.ftree', ''), people_count: 0 }, treeInfo()),
    open_tree: ({ path }) => { throw `Could not find ${path}`; },
    close_tree: () => (state.tree = null, null),
    current_tree: () => treeInfo(),
    make_backup: () => '/Users/test/Documents/Family Tree/Backups/Our Family 2026-12-22.ftree',
    list_people: ({ query }) => { const words = (query ?? '').toLowerCase().split(/\s+/).filter(Boolean); return state.people.filter(p => !p.deleted && words.every(w => [p.title, p.given_names, p.surname, p.maiden_name, p.nickname].join(' ').toLowerCase().includes(w))).map(summary); },
    get_person: ({ id }) => detail(id),
    research_report: () => { const rows = state.people.filter(p => !p.deleted).map(p => ({ person: summary(p), birth_place: state.events.find(e => e.owner_type === 'person' && e.owner_id === p.id && e.kind === 'birth')?.place ?? '', death_place: state.events.find(e => e.owner_type === 'person' && e.owner_id === p.id && e.kind === 'death')?.place ?? '', gaps: gapsFor(p) })).filter(r => r.gaps.length); return { rows, total: rows.reduce((n, r) => n + r.gaps.length, 0), enabled: state.researchItems }; },
    research_items: () => ITEMS,
    set_research_items: ({ items }) => { state.researchItems = items; },
    dismiss_gap: ({ personId, key, note }) => { state.dismissals.push({ person_id: personId, key, note }); return detail(personId); },
    undismiss_gap: ({ personId, key }) => { state.dismissals = state.dismissals.filter(d => !(d.person_id === personId && d.key === key)); return detail(personId); },
    update_research_notes: ({ id, notes }) => { state.people.find(p => p.id === id).research_notes = notes; },
    tree_graph: () => ({ people: state.people.filter(p => !p.deleted).map(summary), families: state.families.map(f => ({ id: f.id, partner1_id: f.p1, partner2_id: f.p2, children: f.children.map(c => ({ person_id: c, relationship: 'biological' })), marriage_display: '' })) }),
    create_person: ({ input }) => createPerson(input),
    update_person: ({ id, input }) => { Object.assign(state.people.find(p => p.id === id), input); return detail(id); },
    update_person_notes: () => null,
    delete_person: ({ id }) => (state.people.find(p => p.id === id).deleted = true, null),
    restore_person: ({ id }) => (state.people.find(p => p.id === id).deleted = false, null),
    add_parent: ({ childId, parent }) => { const pid = resolve(parent); let f = state.families.find(f => f.children.includes(childId) && (!f.p1 || !f.p2)); if (f) { if (!f.p1) f.p1 = pid; else f.p2 = pid; } else state.families.push({ id: nextId++, p1: pid, p2: null, children: [childId] }); return detail(childId); },
    add_spouse: ({ personId, spouse }) => { const sid = resolve(spouse); state.families.push({ id: nextId++, p1: personId, p2: sid, children: [] }); return detail(personId); },
    add_child: ({ personId, familyId, child }) => { const cid = resolve(child); let f = familyId ? state.families.find(f => f.id === familyId) : state.families.find(f => f.p1 === personId || f.p2 === personId); if (!f) { f = { id: nextId++, p1: personId, p2: null, children: [] }; state.families.push(f); } f.children.push(cid); return detail(personId); },
    add_event: ({ ownerType, ownerId, input }) => addEvent(ownerType, ownerId, input),
    update_event: ({ id, input }) => Object.assign(state.events.find(e => e.id === id), input, { date_display: input.date_text }),
    delete_event: ({ id }) => (state.events = state.events.filter(e => e.id !== id), null),
    event_kinds: ({ ownerType }) => ownerType === 'family' ? ['marriage', 'divorce', 'custom'] : ['birth', 'death', 'burial', 'occupation', 'residence', 'custom'],
    preview_date: ({ text }) => ({ text, qualifier: /\d{4}/.test(text) ? 'exact' : 'unknown', sort: null, sort_end: null, display: text.trim() }),
  };
  const listeners = {};
  const emit = (event, payload) => (listeners[event] ?? []).forEach(id => window[`_${id}`]?.({ event, id, payload }));
  handlers['plugin:event|listen'] = ({ event, handler }) => { (listeners[event] ??= []).push(handler); return handler; };
  window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener: (event, eventId) => { listeners[event] = (listeners[event] ?? []).filter(id => id !== eventId); } };
  handlers['plugin:event|unlisten'] = ({ event, eventId }) => { listeners[event] = (listeners[event] ?? []).filter(id => id !== eventId); };
  window.__TAURI_INTERNALS__ = {
    metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main' } },
    transformCallback: (cb) => { const id = nextId++; window[`_${id}`] = cb; return id; },
    invoke: async (cmd, args = {}) => {
      const h = handlers[cmd];
      if (!h) throw `mock: no handler for ${cmd}`;
      return h(args);
    },
  };
  window.__MOCK_STATE__ = state;
})();
