//! Every operation the UI can perform. The frontend never touches SQL.

use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;

use tauri::Emitter;

use tauri::{AppHandle, Manager, State};

use crate::backup;
use crate::dates::{parse_date, ParsedDate};
use crate::db::{events, families, media, people, research, Database};
use crate::error::{AppError, AppResult};
use crate::models::{Event, EventInput, Family, MediaInfo, Person, PersonDetail, PersonInput, PersonSummary, ResearchReport, TreeGraph, TreeInfo};
use crate::settings::{self, AppSettings};
use crate::db::sources::{self, Citation, CitationInput, Source, SourceInput, SourceUse};

/// Opens the system print dialog for what is on screen. `window.print()` is a no-op inside
/// WKWebView on macOS, so the frontend asks for this instead; Windows runs the same JS underneath.
#[tauri::command]
pub fn print_page(window: tauri::WebviewWindow) -> AppResult<()> {
    window.print().map_err(|e| AppError::Other(format!("Could not open the print dialog: {e}")))
}

#[derive(Default)]
pub struct AppState {
    pub db: Mutex<Option<Database>>,
    pub import_cancel: AtomicBool,
    pub import_skip_photos: AtomicBool,
}

fn with_db<T>(state: &State<'_, AppState>, f: impl FnOnce(&Database) -> AppResult<T>) -> AppResult<T> {
    let guard = state.db.lock().map_err(|_| AppError::Other("The tree is busy. Please try again.".into()))?;
    let db = guard.as_ref().ok_or(AppError::NoTreeOpen)?;
    f(db)
}

fn info(db: &Database) -> AppResult<TreeInfo> {
    Ok(TreeInfo {
        path: db.path.to_string_lossy().to_string(),
        name: db.name(),
        people_count: db.people_count()?,
        home_person: db.home_person()?,
        start_person: db.start_person()?,
    })
}

/// Sets, or with None clears, the person the tree opens on.
#[tauri::command]
pub fn set_home_person(state: State<'_, AppState>, id: Option<i64>) -> AppResult<TreeInfo> {
    with_db(&state, |db| {
        db.set_setting("home_person", &id.map(|i| i.to_string()).unwrap_or_default())?;
        info(db)
    })
}

/// Remembers the last person looked at, so the tree reopens there when no home person is set.
#[tauri::command]
pub fn note_viewed(state: State<'_, AppState>, id: i64) -> AppResult<()> {
    with_db(&state, |db| db.set_setting("last_viewed", &id.to_string()))
}

// ---------- app / files ----------

#[tauri::command]
pub fn app_settings(app: AppHandle) -> AppSettings {
    settings::load(&app)
}

#[derive(serde::Serialize)]
pub struct AppInfo {
    pub version: String,
    pub releases_page: String,
}

#[tauri::command]
pub fn app_info(app: AppHandle) -> AppInfo {
    AppInfo { version: app.package_info().version.to_string(), releases_page: crate::updates::RELEASES_PAGE.into() }
}

/// Asks GitHub for the newest release. `force` ignores the "check on start" switch and the
/// skipped version, for the "Check now" button. None means nothing newer to offer.
#[tauri::command]
pub async fn check_for_updates(app: AppHandle, force: bool) -> AppResult<Option<crate::updates::UpdateInfo>> {
    let s = settings::load(&app);
    if !force && !s.check_updates {
        return Ok(None);
    }
    let current = app.package_info().version.to_string();
    let skip = if force { String::new() } else { s.skip_version.clone() };
    tauri::async_runtime::spawn_blocking(move || crate::updates::check(&current, &skip))
        .await
        .map_err(|e| crate::error::AppError::Other(e.to_string()))?
}

#[tauri::command]
pub fn skip_update(app: AppHandle, version: String) -> AppResult<AppSettings> {
    let mut s = settings::load(&app);
    s.skip_version = version.trim().to_string();
    settings::save(&app, &s)?;
    Ok(s)
}

#[tauri::command]
pub fn set_check_updates(app: AppHandle, enabled: bool) -> AppResult<AppSettings> {
    let mut s = settings::load(&app);
    s.check_updates = enabled;
    settings::save(&app, &s)?;
    Ok(s)
}

/// The recently opened trees with what the welcome screen shows on each card.
#[tauri::command]
pub async fn recent_trees(app: AppHandle) -> Vec<settings::RecentTree> {
    tauri::async_runtime::spawn_blocking(move || settings::recent_trees(&app)).await.unwrap_or_default()
}

#[tauri::command]
pub fn set_text_zoom(app: AppHandle, zoom: f64) -> AppResult<AppSettings> {
    let mut s = settings::load(&app);
    s.text_zoom = zoom.clamp(0.8, 2.0);
    settings::save(&app, &s)?;
    Ok(s)
}

#[tauri::command]
pub fn default_tree_dir(app: AppHandle) -> AppResult<String> {
    Ok(settings::default_tree_dir(&app)?.to_string_lossy().to_string())
}

fn with_extension(path: &str) -> PathBuf {
    let mut p = PathBuf::from(path);
    if p.extension().map(|e| e != "ftree").unwrap_or(true) {
        p.set_extension("ftree");
    }
    p
}

#[tauri::command]
pub fn new_tree(app: AppHandle, state: State<'_, AppState>, path: String) -> AppResult<TreeInfo> {
    let path = with_extension(&path);
    let db = Database::create(&path)?;
    let result = info(&db)?;
    *state.db.lock().map_err(|_| AppError::Other("busy".into()))? = Some(db);
    settings::remember_file(&app, &result.path)?;
    Ok(result)
}

#[tauri::command]
pub fn open_tree(app: AppHandle, state: State<'_, AppState>, path: String) -> AppResult<TreeInfo> {
    let db = match Database::open(&PathBuf::from(&path)) {
        Ok(db) => db,
        Err(e) => {
            if matches!(e, AppError::NotFound(_)) {
                settings::forget_file(&app, &path)?;
            }
            return Err(e);
        }
    };
    // One automatic backup per day, taken on open.
    let today = chrono::Local::now().format("%Y-%m-%d").to_string();
    if db.get_setting("last_backup_day")?.as_deref() != Some(today.as_str()) {
        backup::backup_open(&db)?;
        db.set_setting("last_backup_day", &today)?;
    }
    let result = info(&db)?;
    *state.db.lock().map_err(|_| AppError::Other("busy".into()))? = Some(db);
    settings::remember_file(&app, &result.path)?;
    Ok(result)
}

#[tauri::command]
pub fn close_tree(state: State<'_, AppState>) -> AppResult<()> {
    *state.db.lock().map_err(|_| AppError::Other("busy".into()))? = None;
    Ok(())
}

#[tauri::command]
pub fn current_tree(state: State<'_, AppState>) -> AppResult<Option<TreeInfo>> {
    let guard = state.db.lock().map_err(|_| AppError::Other("busy".into()))?;
    guard.as_ref().map(info).transpose()
}

#[tauri::command]
pub fn make_backup(state: State<'_, AppState>) -> AppResult<String> {
    with_db(&state, |db| Ok(backup::backup_open(db)?.to_string_lossy().to_string()))
}

#[tauri::command]
pub fn list_backups(state: State<'_, AppState>) -> AppResult<Vec<String>> {
    with_db(&state, |db| backup::list(&db.path))
}

// ---------- people ----------

#[tauri::command]
pub fn list_people(state: State<'_, AppState>, query: Option<String>) -> AppResult<Vec<PersonSummary>> {
    with_db(&state, |db| people::list(&db.conn, query.as_deref().unwrap_or("")))
}

fn detail(db: &Database, id: i64) -> AppResult<PersonDetail> {
    Ok(PersonDetail {
        person: people::get(&db.conn, id)?,
        events: events::list(&db.conn, "person", id)?,
        parent_families: families::for_child(&db.conn, id)?,
        families: families::for_partner(&db.conn, id)?,
        research: research::for_person(&db.conn, id)?,
        missing_photos: crate::db::missing_photos::list_for_person(&db.conn, id)?,
        citations: sources::for_person(&db.conn, id)?,
        links: crate::db::links::list_for(&db.conn, id)?,
    })
}

#[tauri::command]
pub fn get_person(state: State<'_, AppState>, id: i64) -> AppResult<PersonDetail> {
    with_db(&state, |db| detail(db, id))
}

/// Everything typed on the "Add person" form in one go.
#[derive(Debug, serde::Deserialize)]
pub struct NewPerson {
    #[serde(flatten)]
    pub person: PersonInput,
    #[serde(default)]
    pub birth_date: String,
    #[serde(default)]
    pub birth_place: String,
    #[serde(default)]
    pub death_date: String,
    #[serde(default)]
    pub death_place: String,
}

fn create_person_inner(db: &Database, input: &NewPerson) -> AppResult<i64> {
    let id = people::create(&db.conn, &input.person)?;
    events::set_primary(&db.conn, "person", id, "birth", &input.birth_date, &input.birth_place)?;
    if !input.person.is_living || !input.death_date.trim().is_empty() || !input.death_place.trim().is_empty() {
        events::set_primary(&db.conn, "person", id, "death", &input.death_date, &input.death_place)?;
    }
    Ok(id)
}

#[tauri::command]
pub fn create_person(state: State<'_, AppState>, input: NewPerson) -> AppResult<Person> {
    with_db(&state, |db| {
        let id = create_person_inner(db, &input)?;
        people::get(&db.conn, id)
    })
}

#[tauri::command]
pub fn update_person(state: State<'_, AppState>, id: i64, input: NewPerson) -> AppResult<PersonDetail> {
    with_db(&state, |db| {
        people::update(&db.conn, id, &input.person)?;
        events::set_primary(&db.conn, "person", id, "birth", &input.birth_date, &input.birth_place)?;
        events::set_primary(&db.conn, "person", id, "death", &input.death_date, &input.death_place)?;
        detail(db, id)
    })
}

#[tauri::command]
pub fn update_person_notes(state: State<'_, AppState>, id: i64, notes: String) -> AppResult<()> {
    with_db(&state, |db| people::update_notes(&db.conn, id, &notes))
}

#[tauri::command]
pub fn delete_person(state: State<'_, AppState>, id: i64) -> AppResult<()> {
    with_db(&state, |db| people::delete(&db.conn, id))
}

#[tauri::command]
pub fn restore_person(state: State<'_, AppState>, id: i64) -> AppResult<()> {
    with_db(&state, |db| people::restore(&db.conn, id))
}

// ---------- relationships ----------

#[derive(Debug, serde::Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum PersonRef {
    Existing { id: i64 },
    New { person: NewPerson },
}

fn resolve(db: &Database, r: &PersonRef) -> AppResult<i64> {
    match r {
        PersonRef::Existing { id } => {
            if !people::exists(&db.conn, *id)? {
                return Err(AppError::NotFound("That person is no longer in the tree.".into()));
            }
            Ok(*id)
        }
        PersonRef::New { person } => create_person_inner(db, person),
    }
}

/// Add a parent to `child_id`. Fills the open slot of an existing parent family,
/// otherwise creates a new family with this parent and the child in it.
#[tauri::command]
pub fn add_parent(state: State<'_, AppState>, child_id: i64, parent: PersonRef) -> AppResult<PersonDetail> {
    with_db(&state, |db| {
        let parent_id = resolve(db, &parent)?;
        let existing = families::for_child(&db.conn, child_id)?;
        let open_slot = existing.iter().find(|f| f.partner1.is_none() || f.partner2.is_none());
        match open_slot {
            Some(f) => families::set_partner(&db.conn, f.id, parent_id)?,
            None => {
                let fid = families::create(&db.conn, Some(parent_id), None)?;
                families::add_child(&db.conn, fid, child_id, "biological")?;
            }
        }
        detail(db, child_id)
    })
}

#[tauri::command]
pub fn add_spouse(state: State<'_, AppState>, person_id: i64, spouse: PersonRef) -> AppResult<PersonDetail> {
    with_db(&state, |db| {
        let spouse_id = resolve(db, &spouse)?;
        // Reuse a single-parent family of this person if there is one.
        let singles = families::for_partner(&db.conn, person_id)?;
        match singles.iter().find(|f| f.partner1.is_none() || f.partner2.is_none()) {
            Some(f) => families::set_partner(&db.conn, f.id, spouse_id)?,
            None => {
                families::create(&db.conn, Some(person_id), Some(spouse_id))?;
            }
        }
        detail(db, person_id)
    })
}

/// Add a child to `person_id`. `family_id` picks which union; None means the
/// person's only (or a new single-parent) family.
#[tauri::command]
pub fn add_child(state: State<'_, AppState>, person_id: i64, family_id: Option<i64>, child: PersonRef, relationship: Option<String>) -> AppResult<PersonDetail> {
    with_db(&state, |db| {
        let child_id = resolve(db, &child)?;
        let fid = match family_id {
            Some(f) => f,
            None => {
                let fams = families::for_partner(&db.conn, person_id)?;
                match fams.as_slice() {
                    [only] => only.id,
                    [] => families::create(&db.conn, Some(person_id), None)?,
                    _ => return Err(AppError::Invalid("This person has more than one family. Please choose which one.".into())),
                }
            }
        };
        families::add_child(&db.conn, fid, child_id, relationship.as_deref().unwrap_or("biological"))?;
        detail(db, person_id)
    })
}

#[tauri::command]
pub fn remove_child(state: State<'_, AppState>, family_id: i64, child_id: i64) -> AppResult<()> {
    with_db(&state, |db| families::remove_child(&db.conn, family_id, child_id))
}

#[tauri::command]
pub fn tree_graph(state: State<'_, AppState>) -> AppResult<TreeGraph> {
    with_db(&state, |db| families::graph(&db.conn))
}

#[tauri::command]
pub fn get_family(state: State<'_, AppState>, id: i64) -> AppResult<Family> {
    with_db(&state, |db| families::get(&db.conn, id))
}

#[tauri::command]
pub fn update_family_notes(state: State<'_, AppState>, id: i64, notes: String) -> AppResult<()> {
    with_db(&state, |db| families::update_notes(&db.conn, id, &notes))
}

#[tauri::command]
pub fn delete_family(state: State<'_, AppState>, id: i64) -> AppResult<()> {
    with_db(&state, |db| families::delete(&db.conn, id))
}

// ---------- events ----------

#[tauri::command]
pub fn add_event(state: State<'_, AppState>, owner_type: String, owner_id: i64, input: EventInput) -> AppResult<Event> {
    with_db(&state, |db| {
        let id = events::create(&db.conn, &owner_type, owner_id, &input)?;
        events::get(&db.conn, id)
    })
}

#[tauri::command]
pub fn update_event(state: State<'_, AppState>, id: i64, input: EventInput) -> AppResult<Event> {
    with_db(&state, |db| {
        events::update(&db.conn, id, &input)?;
        events::get(&db.conn, id)
    })
}

#[tauri::command]
pub fn delete_event(state: State<'_, AppState>, id: i64) -> AppResult<()> {
    with_db(&state, |db| events::delete(&db.conn, id))
}

#[tauri::command]
pub fn event_kinds(owner_type: String) -> Vec<&'static str> {
    match owner_type.as_str() {
        "family" => events::FAMILY_KINDS.to_vec(),
        _ => events::PERSON_KINDS.to_vec(),
    }
}

/// Live preview while the user types a date.
#[tauri::command]
pub fn preview_date(text: String) -> ParsedDate {
    parse_date(&text)
}

// ---------- photos ----------

#[derive(Debug, serde::Serialize)]
pub struct AddPhotosResult {
    pub added: Vec<MediaInfo>,
    /// Human-readable reasons for files that could not be added.
    pub failed: Vec<String>,
}

/// Decode and resize off the main thread, then store everything in one transaction.
#[tauri::command]
pub async fn add_photos(app: AppHandle, owner_type: String, owner_id: i64, paths: Vec<String>) -> AppResult<AddPhotosResult> {
    let processed = tauri::async_runtime::spawn_blocking(move || {
        paths.iter().map(|p| crate::media::process_file(Path::new(p))).collect::<Vec<_>>()
    })
    .await
    .map_err(|e| AppError::Other(e.to_string()))?;

    let state = app.state::<AppState>();
    with_db(&state, |db| {
        let mut added = Vec::new();
        let mut failed = Vec::new();
        for result in processed {
            match result {
                Ok(img) => {
                    let id = media::insert(&db.conn, &img)?;
                    media::link(&db.conn, id, &owner_type, owner_id)?;
                    added.push(media::get(&db.conn, id)?);
                }
                Err(e) => failed.push(e.to_string()),
            }
        }
        if added.is_empty() && !failed.is_empty() {
            return Err(AppError::Invalid(failed.join("\n")));
        }
        Ok(AddPhotosResult { added, failed })
    })
}

#[tauri::command]
pub fn list_media(state: State<'_, AppState>, owner_type: String, owner_id: i64) -> AppResult<Vec<MediaInfo>> {
    with_db(&state, |db| media::list_for(&db.conn, &owner_type, owner_id))
}

/// Raw JPEG bytes; the UI turns them into an object URL.
#[tauri::command]
pub fn media_bytes(state: State<'_, AppState>, id: i64, thumbnail: bool) -> AppResult<tauri::ipc::Response> {
    with_db(&state, |db| {
        let (bytes, _mime) = media::bytes(&db.conn, id, thumbnail)?;
        Ok(tauri::ipc::Response::new(bytes))
    })
}

#[tauri::command]
pub fn update_media(state: State<'_, AppState>, id: i64, caption: String, date_text: String) -> AppResult<MediaInfo> {
    with_db(&state, |db| {
        media::update(&db.conn, id, &caption, &date_text)?;
        media::get(&db.conn, id)
    })
}

#[tauri::command]
pub fn unlink_media(state: State<'_, AppState>, id: i64, owner_type: String, owner_id: i64) -> AppResult<()> {
    with_db(&state, |db| media::unlink(&db.conn, id, &owner_type, owner_id))
}

#[tauri::command]
pub fn restore_media(state: State<'_, AppState>, id: i64, owner_type: String, owner_id: i64) -> AppResult<()> {
    with_db(&state, |db| media::restore(&db.conn, id, &owner_type, owner_id))
}

#[tauri::command]
pub fn set_profile_photo(state: State<'_, AppState>, person_id: i64, media_id: Option<i64>) -> AppResult<()> {
    with_db(&state, |db| media::set_profile(&db.conn, person_id, media_id))
}

/// Save the stored copy of a photo to a file the user chose.
#[tauri::command]
pub fn export_media(state: State<'_, AppState>, id: i64, dest: String) -> AppResult<()> {
    with_db(&state, |db| {
        let (bytes, _mime) = media::bytes(&db.conn, id, false)?;
        let mut path = PathBuf::from(dest);
        if path.extension().is_none() {
            path.set_extension("jpg");
        }
        std::fs::write(path, bytes)?;
        Ok(())
    })
}

// ---------- GEDCOM ----------

#[tauri::command]
pub fn preview_gedcom(path: String) -> AppResult<crate::gedcom::GedcomPreview> {
    crate::gedcom::preview(Path::new(&path))
}

/// Backs up the open tree, then imports everything from the file into it.
#[tauri::command]
pub async fn import_gedcom(app: AppHandle, path: String, media_dir: Option<String>) -> AppResult<crate::gedcom::ImportReport> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<AppState>();
        state.import_cancel.store(false, Ordering::Relaxed);
        state.import_skip_photos.store(false, Ordering::Relaxed);
        let emit = |p: crate::gedcom::ImportProgress| { let _ = app.emit("import-progress", p); };
        let control = crate::gedcom::ImportControl { progress: &emit, cancel: &state.import_cancel, skip_photos: &state.import_skip_photos };
        with_db(&state, |db| {
            backup::backup_open(db)?;
            let mut report = crate::gedcom::import_file(db, Path::new(&path), media_dir.as_deref().map(Path::new), &control)?;
            report.when = chrono::Local::now().to_rfc3339();
            report.file_name = Path::new(&path).file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
            // Keep it in the tree so it can be looked at again later.
            if let Ok(json) = serde_json::to_string(&report) {
                let _ = db.set_setting("last_import_report", &json);
            }
            Ok(report)
        })
    })
    .await
    .map_err(|e| AppError::Other(e.to_string()))?
}

/// Writes the open tree as a GEDCOM file, with photos in a folder next to it if asked.
#[tauri::command]
pub async fn export_gedcom(app: AppHandle, path: String, include_photos: bool) -> AppResult<crate::gedcom::export::ExportReport> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<AppState>();
        with_db(&state, |db| crate::gedcom::export::export(db, Path::new(&path), include_photos))
    })
    .await
    .map_err(|e| AppError::Other(e.to_string()))?
}

/// How many photos from imports are still unaccounted for.
#[tauri::command]
pub fn missing_photo_count(state: State<'_, AppState>) -> AppResult<i64> {
    with_db(&state, |db| crate::db::missing_photos::open_count(&db.conn))
}

/// Look for the still-missing photos under another folder.
#[tauri::command]
pub async fn find_missing_photos(app: AppHandle, media_dir: String) -> AppResult<crate::gedcom::PhotoSearchReport> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<AppState>();
        state.import_cancel.store(false, Ordering::Relaxed);
        state.import_skip_photos.store(false, Ordering::Relaxed);
        let emit = |p: crate::gedcom::ImportProgress| { let _ = app.emit("import-progress", p); };
        let control = crate::gedcom::ImportControl { progress: &emit, cancel: &state.import_cancel, skip_photos: &state.import_skip_photos };
        with_db(&state, |db| {
            let result = crate::gedcom::find_missing_photos(db, Path::new(&media_dir), &control)?;
            // Keep the stored import report in step: photos found now move from "not found" to "found".
            if let Some(json) = db.get_setting("last_import_report")? {
                if let Ok(mut report) = serde_json::from_str::<crate::gedcom::ImportReport>(&json) {
                    report.absorb_search(&result);
                    if let Ok(json) = serde_json::to_string(&report) {
                        let _ = db.set_setting("last_import_report", &json);
                    }
                }
            }
            Ok(result)
        })
    })
    .await
    .map_err(|e| AppError::Other(e.to_string()))?
}

/// The user picked the file for one missing photo by hand.
#[tauri::command]
pub async fn resolve_missing_photo(app: AppHandle, id: i64, path: String) -> AppResult<PersonDetail> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<AppState>();
        with_db(&state, |db| {
            let m = crate::db::missing_photos::get(&db.conn, id)?;
            let bytes = crate::media::read_source(Path::new(&path))?;
            let hash = crate::media::fingerprint(&bytes);
            let mid = match media::find_by_hash(&db.conn, &hash)? {
                Some(existing) => existing,
                None => media::insert_with_hash(&db.conn, &crate::media::process_bytes(&bytes)?, Some(&hash))?,
            };
            media::link(&db.conn, mid, "person", m.person_id)?;
            let has_profile: bool = db.conn.query_row("SELECT profile_media_id IS NOT NULL FROM person WHERE id=?1", [m.person_id], |r| r.get(0))?;
            if m.is_primary || !has_profile {
                media::set_profile(&db.conn, m.person_id, Some(mid))?;
            }
            crate::db::missing_photos::resolve(&db.conn, id)?;
            detail(db, m.person_id)
        })
    })
    .await
    .map_err(|e| AppError::Other(e.to_string()))?
}

/// Give up on one missing photo.
#[tauri::command]
pub fn dismiss_missing_photo(state: State<'_, AppState>, id: i64) -> AppResult<PersonDetail> {
    with_db(&state, |db| {
        let m = crate::db::missing_photos::get(&db.conn, id)?;
        crate::db::missing_photos::dismiss(&db.conn, id)?;
        detail(db, m.person_id)
    })
}

/// Stop looking for the photos that are still missing (they come off the count).
#[tauri::command]
pub fn give_up_missing_photos(state: State<'_, AppState>) -> AppResult<()> {
    with_db(&state, |db| {
        for m in crate::db::missing_photos::list_open(&db.conn)? {
            crate::db::missing_photos::dismiss(&db.conn, m.id)?;
        }
        Ok(())
    })
}

// ---------- web links ----------

#[tauri::command]
pub fn add_link(state: State<'_, AppState>, person_id: i64, url: String, label: String) -> AppResult<PersonDetail> {
    with_db(&state, |db| {
        crate::db::links::add(&db.conn, person_id, &url, &label)?;
        detail(db, person_id)
    })
}

#[tauri::command]
pub fn delete_link(state: State<'_, AppState>, id: i64) -> AppResult<PersonDetail> {
    with_db(&state, |db| {
        let person_id = crate::db::links::delete(&db.conn, id)?;
        detail(db, person_id)
    })
}

// ---------- sources and citations ----------

#[derive(Debug, serde::Serialize)]
pub struct SourceDetail {
    pub source: Source,
    pub uses: Vec<SourceUse>,
}

#[tauri::command]
pub fn list_sources(state: State<'_, AppState>, query: Option<String>) -> AppResult<Vec<Source>> {
    with_db(&state, |db| sources::list(&db.conn, query.as_deref().unwrap_or("")))
}

#[tauri::command]
pub fn get_source(state: State<'_, AppState>, id: i64) -> AppResult<SourceDetail> {
    with_db(&state, |db| Ok(SourceDetail { source: sources::get(&db.conn, id)?, uses: sources::uses(&db.conn, id)? }))
}

#[tauri::command]
pub fn create_source(state: State<'_, AppState>, input: SourceInput) -> AppResult<Source> {
    with_db(&state, |db| {
        let id = sources::create(&db.conn, &input)?;
        sources::get(&db.conn, id)
    })
}

#[tauri::command]
pub fn update_source(state: State<'_, AppState>, id: i64, input: SourceInput) -> AppResult<Source> {
    with_db(&state, |db| {
        sources::update(&db.conn, id, &input)?;
        sources::get(&db.conn, id)
    })
}

/// Removes a source and its citations; returns how many citations were removed.
#[tauri::command]
pub fn delete_source(state: State<'_, AppState>, id: i64) -> AppResult<i64> {
    with_db(&state, |db| sources::delete(&db.conn, id))
}

#[tauri::command]
pub fn add_citation(state: State<'_, AppState>, owner_type: String, owner_id: i64, input: CitationInput) -> AppResult<Citation> {
    with_db(&state, |db| {
        let id = sources::cite(&db.conn, &owner_type, owner_id, &input)?;
        sources::get_citation(&db.conn, id)
    })
}

#[tauri::command]
pub fn update_citation(state: State<'_, AppState>, id: i64, input: CitationInput) -> AppResult<Citation> {
    with_db(&state, |db| {
        sources::update_citation(&db.conn, id, &input)?;
        sources::get_citation(&db.conn, id)
    })
}

#[tauri::command]
pub fn delete_citation(state: State<'_, AppState>, id: i64) -> AppResult<()> {
    with_db(&state, |db| sources::delete_citation(&db.conn, id))
}

/// The report from the most recent import into the open tree, if any.
#[tauri::command]
pub fn last_import_report(state: State<'_, AppState>) -> AppResult<Option<crate::gedcom::ImportReport>> {
    with_db(&state, |db| {
        Ok(db.get_setting("last_import_report")?.and_then(|json| serde_json::from_str(&json).ok()))
    })
}

/// Ask a running import to stop (nothing is kept) or to finish without the remaining photos.
#[tauri::command]
pub fn control_import(state: State<'_, AppState>, action: String) {
    match action.as_str() {
        "cancel" => state.import_cancel.store(true, Ordering::Relaxed),
        "skip_photos" => state.import_skip_photos.store(true, Ordering::Relaxed),
        _ => {}
    }
}

// ---------- research ("to find out") ----------

#[tauri::command]
pub fn research_report(state: State<'_, AppState>) -> AppResult<ResearchReport> {
    with_db(&state, |db| research::report(&db.conn))
}

#[tauri::command]
pub fn research_items() -> Vec<(String, String)> {
    research::ITEMS.iter().map(|(k, l)| (k.to_string(), l.to_string())).collect()
}

#[tauri::command]
pub fn set_research_items(state: State<'_, AppState>, items: Vec<String>) -> AppResult<()> {
    with_db(&state, |db| research::set_enabled_items(&db.conn, &items))
}

#[tauri::command]
pub fn dismiss_gap(state: State<'_, AppState>, person_id: i64, key: String, note: String) -> AppResult<PersonDetail> {
    with_db(&state, |db| {
        research::dismiss(&db.conn, person_id, &key, &note)?;
        detail(db, person_id)
    })
}

#[tauri::command]
pub fn undismiss_gap(state: State<'_, AppState>, person_id: i64, key: String) -> AppResult<PersonDetail> {
    with_db(&state, |db| {
        research::undismiss(&db.conn, person_id, &key)?;
        detail(db, person_id)
    })
}

#[tauri::command]
pub fn update_research_notes(state: State<'_, AppState>, id: i64, notes: String) -> AppResult<()> {
    with_db(&state, |db| people::update_research_notes(&db.conn, id, &notes))
}

/// Write plain text (e.g. the import report) to a file the user chose.
#[tauri::command]
pub fn save_text_file(dest: String, text: String) -> AppResult<()> {
    let mut path = PathBuf::from(dest);
    if path.extension().is_none() {
        path.set_extension("txt");
    }
    std::fs::write(path, text)?;
    Ok(())
}
