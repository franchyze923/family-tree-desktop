// Fake Tauri bridge so the UI can run in a plain browser for smoke tests.
(() => {
  let nextId = 1;
  const state = { tree: null, people: [], events: [], families: [], settings: { recent_files: [], last_opened: null, text_zoom: 1.0 } };
  const now = () => new Date().toISOString();
  const summary = (p) => {
    const b = state.events.find(e => e.owner_type === 'person' && e.owner_id === p.id && e.kind === 'birth');
    const d = state.events.find(e => e.owner_type === 'person' && e.owner_id === p.id && e.kind === 'death');
    return { id: p.id, given_names: p.given_names, surname: p.surname, sex: p.sex, is_living: p.is_living, profile_media_id: p.profile_media_id ?? null,
      birth_display: b?.date_text ?? '', birth_sort: null, death_display: d?.date_text ?? '', death_sort: null };
  };
  const fam = (f) => ({ id: f.id, partner1: f.p1 ? summary(state.people.find(p => p.id === f.p1)) : null, partner2: f.p2 ? summary(state.people.find(p => p.id === f.p2)) : null,
    children: f.children.map(cid => ({ person: summary(state.people.find(p => p.id === cid)), relationship: 'biological', sort_order: 0 })), events: state.events.filter(e => e.owner_type === 'family' && e.owner_id === f.id), notes: '' });
  const detail = (id) => {
    const person = state.people.find(p => p.id === id && !p.deleted);
    if (!person) throw 'That person is no longer in the tree.';
    return { person, events: state.events.filter(e => e.owner_type === 'person' && e.owner_id === id),
      parent_families: state.families.filter(f => f.children.includes(id)).map(fam),
      families: state.families.filter(f => f.p1 === id || f.p2 === id).map(fam) };
  };
  const addEvent = (owner_type, owner_id, input) => {
    const e = { id: nextId++, owner_type, owner_id, kind: input.kind, label: input.label ?? '', date_text: input.date_text ?? '', date_qualifier: 'exact', date_sort: null, date_sort_end: null,
      date_display: input.date_text ?? '', place: input.place ?? '', description: input.description ?? '', notes: input.notes ?? '', sort_order: 0 };
    state.events.push(e); return e;
  };
  const createPerson = (input) => {
    if (!input.given_names.trim() && !input.surname.trim()) throw 'Please enter at least a first name or a surname.';
    const p = { id: nextId++, given_names: input.given_names, surname: input.surname, maiden_name: input.maiden_name ?? '', nickname: input.nickname ?? '', sex: input.sex, is_living: input.is_living, profile_media_id: null, notes: input.notes ?? '', created_at: now(), updated_at: now() };
    state.people.push(p);
    if (input.birth_date || input.birth_place) addEvent('person', p.id, { kind: 'birth', date_text: input.birth_date, place: input.birth_place });
    if (!input.is_living && (input.death_date || input.death_place)) addEvent('person', p.id, { kind: 'death', date_text: input.death_date, place: input.death_place });
    return p;
  };
  const resolve = (ref) => ref.kind === 'existing' ? ref.id : createPerson(ref.person).id;
  const treeInfo = () => state.tree && { ...state.tree, people_count: state.people.filter(p => !p.deleted).length };
  // 1x1 PNG (tan) so <img> elements have something real to render.
  const PNG = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADgQF/ZBqZ2gAAAABJRU5ErkJggg=='), c => c.charCodeAt(0));
  state.media = []; state.links = [];
  const mediaInfo = (m) => ({ id: m.id, caption: m.caption, date_text: m.date_text, date_display: m.date_text, width: 800, height: 600, mime: 'image/jpeg', created_at: now() });
  const handlers = {
    'plugin:dialog|save': ({ options }) => (options?.filters?.[0]?.name === 'JPEG photo' ? '/Users/test/Desktop/copy.jpg' : '/Users/test/Documents/Family Tree/Our Family.ftree'),
    'plugin:dialog|open': ({ options }) => (options?.filters?.[0]?.name === 'Photos' ? ['/Users/test/Pictures/a.jpg', '/Users/test/Pictures/b.heic'] : options?.filters?.[0]?.name === 'GEDCOM family file' ? '/Users/test/Desktop/old-tree.ged' : null),
    preview_gedcom: ({ path }) => ({ people: 3, families: 1, photos: 0, file_name: path.split('/').pop() }),
    import_gedcom: () => { const a = createPerson({ given_names: 'Imported', surname: 'Ancestor', sex: 'male', is_living: false }); const b = createPerson({ given_names: 'Imported', surname: 'Spouse', sex: 'female', is_living: false }); const c = createPerson({ given_names: 'Imported', surname: 'Child', sex: 'unknown', is_living: true }); state.families.push({ id: nextId++, p1: a.id, p2: b.id, children: [c.id] }); return { people: 3, families: 1, events: 2, notes: 1, photos_added: 0, photos_missing: 0, sources_skipped: 1, warnings: ['Family F9 has children but no parents; its 1 children were left unlinked.'] }; },
    add_photos: ({ ownerType, ownerId, paths }) => { const added = paths.map(p => { const m = { id: nextId++, caption: '', date_text: '', path: p }; state.media.push(m); state.links.push({ media_id: m.id, owner_type: ownerType, owner_id: ownerId }); return mediaInfo(m); }); return { added, failed: [] }; },
    list_media: ({ ownerType, ownerId }) => state.links.filter(l => l.owner_type === ownerType && l.owner_id === ownerId).map(l => mediaInfo(state.media.find(m => m.id === l.media_id))),
    media_bytes: () => PNG.buffer.slice(0),
    update_media: ({ id, caption, dateText }) => { const m = state.media.find(m => m.id === id); m.caption = caption; m.date_text = dateText; return mediaInfo(m); },
    unlink_media: ({ id, ownerType, ownerId }) => { state.links = state.links.filter(l => !(l.media_id === id && l.owner_type === ownerType && l.owner_id === ownerId)); state.people.forEach(p => { if (p.profile_media_id === id) p.profile_media_id = null; }); return null; },
    restore_media: ({ id, ownerType, ownerId }) => (state.links.push({ media_id: id, owner_type: ownerType, owner_id: ownerId }), null),
    set_profile_photo: ({ personId, mediaId }) => (state.people.find(p => p.id === personId).profile_media_id = mediaId, null),
    export_media: () => null,
    app_settings: () => state.settings,
    set_text_zoom: ({ zoom }) => (state.settings.text_zoom = zoom, state.settings),
    default_tree_dir: () => '/Users/test/Documents/Family Tree',
    new_tree: ({ path }) => (state.tree = { path, name: path.split('/').pop().replace('.ftree', ''), people_count: 0 }, treeInfo()),
    open_tree: ({ path }) => { throw `Could not find ${path}`; },
    close_tree: () => (state.tree = null, null),
    current_tree: () => treeInfo(),
    make_backup: () => '/Users/test/Documents/Family Tree/Backups/Our Family 2026-12-22.ftree',
    list_people: ({ query }) => state.people.filter(p => !p.deleted && (p.given_names + ' ' + p.surname).toLowerCase().includes((query ?? '').toLowerCase())).map(summary),
    get_person: ({ id }) => detail(id),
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
