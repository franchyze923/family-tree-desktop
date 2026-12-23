//! Import GEDCOM 5.5 / 5.5.1 files (what Family Tree Maker, Ancestry and most
//! programs export) into an open tree.

pub mod encoding;
pub mod export;
pub mod parser;

use std::collections::{HashMap, HashSet, VecDeque};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};

use rusqlite::Connection;
use serde::{Deserialize, Serialize};

use crate::db::sources::{self, CitationInput, SourceInput};
use crate::db::{events, families, links, media, missing_photos, people, Database};
use crate::error::{AppError, AppResult};
use crate::models::{EventInput, PersonInput};
use parser::Node;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PhotoOutcome {
    pub person: String,
    pub file: String,
    /// "" when found; otherwise why it was not added
    pub reason: String,
}

#[derive(Debug, Default, Serialize, Deserialize)]
pub struct ImportReport {
    /// When this import ran (RFC 3339), filled in when the report is stored.
    #[serde(default)]
    pub when: String,
    #[serde(default)]
    pub file_name: String,
    pub photos_found: Vec<PhotoOutcome>,
    pub photos_not_found: Vec<PhotoOutcome>,
    pub people: usize,
    pub families: usize,
    pub events: usize,
    pub notes: usize,
    pub photos_added: usize,
    /// Of those added, how many were the same picture as one already in the tree.
    #[serde(default)]
    pub photos_deduplicated: usize,
    pub photos_missing: usize,
    /// Older reports, from before sources were imported. Always 0 now.
    #[serde(default)]
    pub sources_skipped: usize,
    #[serde(default)]
    pub sources: usize,
    #[serde(default)]
    pub citations: usize,
    /// Web links such as Find a Grave memorials and FamilySearch profiles.
    #[serde(default)]
    pub links: usize,
    pub warnings: Vec<String>,
}

/// Sent to the UI while an import runs.
#[derive(Debug, Clone, Serialize)]
pub struct ImportProgress {
    /// "indexing" | "people" | "families" | "matching" | "photos" | "finishing"
    pub phase: String,
    pub done: usize,
    pub total: usize,
    pub detail: String,
    /// Set once in the "matching" phase: how many referenced photos exist in the chosen folder.
    pub matched: Option<usize>,
    /// While scanning: how many of the wanted photo names have been spotted so far.
    #[serde(default)]
    pub spotted: usize,
    /// The last few photos spotted or added, newest last, so the user can see it working.
    #[serde(default)]
    pub recent: Vec<String>,
}

/// How the import talks back: a progress callback plus two flags the UI can raise.
pub struct ImportControl<'a> {
    pub progress: &'a dyn Fn(ImportProgress),
    pub cancel: &'a AtomicBool,
    pub skip_photos: &'a AtomicBool,
}

impl ImportControl<'_> {
    fn report(&self, phase: &str, done: usize, total: usize, detail: impl Into<String>) {
        (self.progress)(ImportProgress { phase: phase.into(), done, total, detail: detail.into(), matched: None, spotted: 0, recent: vec![] });
    }
    fn report_with(&self, phase: &str, done: usize, total: usize, detail: impl Into<String>, spotted: usize, recent: &VecDeque<String>) {
        (self.progress)(ImportProgress { phase: phase.into(), done, total, detail: detail.into(), matched: None, spotted, recent: recent.iter().cloned().collect() });
    }
    fn cancelled(&self) -> bool {
        self.cancel.load(Ordering::Relaxed)
    }
}

#[cfg(test)]
static NO_FLAG: AtomicBool = AtomicBool::new(false);

#[cfg(test)]
fn silent() -> ImportControl<'static> {
    fn noop(_: ImportProgress) {}
    ImportControl { progress: &noop, cancel: &NO_FLAG, skip_photos: &NO_FLAG }
}

#[derive(Debug, Serialize)]
pub struct GedcomPreview {
    pub people: usize,
    pub families: usize,
    pub photos: usize,
    pub file_name: String,
}

pub fn preview(path: &Path) -> AppResult<GedcomPreview> {
    let text = encoding::decode(&std::fs::read(path)?);
    let roots = parser::parse(&text);
    let count = |tag: &str| roots.iter().filter(|r| r.tag == tag).count();
    if count("INDI") == 0 && count("FAM") == 0 {
        return Err(AppError::Invalid("That file does not look like a GEDCOM family file.".into()));
    }
    let photos = roots.iter().filter(|r| r.tag == "INDI").map(|r| r.children_tagged("OBJE").count()).sum::<usize>() + count("OBJE");
    Ok(GedcomPreview {
        people: count("INDI"),
        families: count("FAM"),
        photos,
        file_name: path.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default(),
    })
}

pub fn import_file(db: &Database, path: &Path, media_dir: Option<&Path>, control: &ImportControl) -> AppResult<ImportReport> {
    let text = encoding::decode(&std::fs::read(path)?);
    import_text(db, &text, path.parent(), media_dir, control)
}

pub fn import_text(db: &Database, text: &str, base_dir: Option<&Path>, media_dir: Option<&Path>, control: &ImportControl) -> AppResult<ImportReport> {
    let roots = parser::parse(text);
    let index = match media_dir {
        Some(dir) => {
            let wanted = wanted_names(roots.iter().flat_map(|r| r.children_tagged("OBJE").chain(std::iter::once(r)).map(object_file)));
            index_folder(dir, control, &wanted)?
        }
        None => HashMap::new(),
    };
    let tx = db.conn.unchecked_transaction()?;
    let report = Importer::new(&tx, &roots, base_dir, index, control).run()?;
    control.report("finishing", 0, 0, "Saving the tree…");
    tx.commit()?;
    Ok(report)
}

impl ImportReport {
    /// Fold a later "look in another folder" result into this report: each photo found
    /// is removed from the not-found list (matched by person and file name) and added
    /// to the found list, and the counts follow.
    pub fn absorb_search(&mut self, search: &PhotoSearchReport) {
        for f in &search.found {
            let wanted = Path::new(&f.file).file_name().map(|n| n.to_string_lossy().to_lowercase()).unwrap_or_default();
            if let Some(pos) = self.photos_not_found.iter().position(|nf| {
                nf.person == f.person && Path::new(&nf.file.replace('\\', "/")).file_name().map(|n| n.to_string_lossy().to_lowercase()).unwrap_or_default() == wanted
            }) {
                self.photos_not_found.remove(pos);
                self.photos_missing = self.photos_missing.saturating_sub(1);
            }
            self.photos_added += 1;
            if f.reason.contains("already stored") {
                self.photos_deduplicated += 1;
            }
            self.photos_found.push(PhotoOutcome { person: f.person.clone(), file: f.file.clone(), reason: join_notes(&f.reason, &format!("found later in {}", search.folder)) });
        }
    }
}

/// Result of looking for the still-missing photos in another folder.
#[derive(Debug, Default, Serialize, Deserialize)]
pub struct PhotoSearchReport {
    pub folder: String,
    pub found: Vec<PhotoOutcome>,
    pub not_found: Vec<PhotoOutcome>,
    pub remaining: usize,
}

/// Try again for every photo still marked missing, by file name under `dir`.
/// Each photo found is attached to its person; a profile photo is set if they have none.
pub fn find_missing_photos(db: &Database, dir: &Path, control: &ImportControl) -> AppResult<PhotoSearchReport> {
    let pending = missing_photos::list_open(&db.conn)?;
    let wanted = wanted_names(pending.iter().map(|m| m.file.clone()));
    let index = index_folder(dir, control, &wanted)?;
    let mut recent: VecDeque<String> = VecDeque::new();
    let mut report = PhotoSearchReport { folder: dir.display().to_string(), ..Default::default() };
    let total = pending.len();
    let resolved: Vec<(missing_photos::MissingPhoto, Option<(PathBuf, String)>)> = pending.into_iter().map(|m| { let hit = lookup(&index, &m.file); (m, hit) }).collect();
    let matched = resolved.iter().filter(|(_, p)| p.is_some()).count();
    (control.progress)(ImportProgress {
        phase: "matching".into(), done: 0, total,
        detail: if matched == 0 { format!("None of the {total} missing photos are in that folder.") } else { format!("Found {matched} of {total} missing photos.") },
        matched: Some(matched), spotted: matched, recent: vec![],
    });
    let jobs: Vec<(usize, PathBuf)> = resolved.iter().enumerate().filter_map(|(i, (_, hit))| hit.as_ref().map(|(p, _)| (i, p.clone()))).collect();
    let mut results: Vec<Option<Result<(String, crate::media::ProcessedImage), String>>> = (0..total).map(|_| None).collect();
    let mut processed = 0usize;
    let mut cancelled = false;
    let stop = AtomicBool::new(false);
    prepare_photos_parallel(jobs, &stop, |idx, result| {
        if control.cancelled() {
            cancelled = true;
            return false;
        }
        processed += 1;
        if result.is_ok() {
            let (m, hit) = &resolved[idx];
            let file = hit.as_ref().and_then(|(p, _)| p.file_name()).map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
            push_recent(&mut recent, format!("{} — {}", m.person_name, file));
        }
        results[idx] = Some(result);
        if processed % 5 == 0 {
            control.report_with("photos", processed, total, format!("Adding photos: {processed} of {total}"), 0, &recent);
        }
        true
    });
    if cancelled {
        return Err(cancelled_error());
    }
    let tx = db.conn.unchecked_transaction()?;
    for (i, (m, hit)) in resolved.into_iter().enumerate() {
        let Some((path, note)) = hit else {
            report.not_found.push(PhotoOutcome { person: m.person_name, file: m.file, reason: "not found".into() });
            continue;
        };
        let Some(result) = results[i].take() else {
            report.not_found.push(PhotoOutcome { person: m.person_name, file: m.file, reason: "not attempted".into() });
            continue;
        };
        match result.map_err(AppError::Other).and_then(|(hash, img)| {
            let (mid, existed) = store_prepared(&tx, &hash, &img)?;
            media::link(&tx, mid, "person", m.person_id)?;
            let has_profile: bool = tx.query_row("SELECT profile_media_id IS NOT NULL FROM person WHERE id=?1", [m.person_id], |r| r.get(0))?;
            if m.is_primary || !has_profile {
                media::set_profile(&tx, m.person_id, Some(mid))?;
            }
            missing_photos::resolve(&tx, m.id)?;
            Ok(existed)
        }) {
            Ok(existed) => report.found.push(PhotoOutcome {
                person: m.person_name,
                file: path.display().to_string(),
                reason: join_notes(&note, if existed { "same picture as one already stored, linked instead of copied" } else { "" }),
            }),
            Err(e) => report.not_found.push(PhotoOutcome { person: m.person_name, file: m.file, reason: format!("could not be read: {e}") }),
        }
    }
    control.report("finishing", 0, 0, "Saving the tree…");
    tx.commit()?;
    report.remaining = missing_photos::open_count(&db.conn)? as usize;
    Ok(report)
}

fn cancelled_error() -> AppError {
    AppError::Invalid("Import cancelled. Nothing was added.".into())
}

type FileIndex = HashMap<String, Vec<PathBuf>>;

const RECENT: usize = 8;

fn push_recent(recent: &mut VecDeque<String>, item: String) {
    if recent.len() == RECENT {
        recent.pop_front();
    }
    recent.push_back(item);
}

/// Lower-cased file names of the photos we are hoping to find.
fn wanted_names<'a>(files: impl Iterator<Item = String>) -> HashSet<String> {
    files
        .filter(|f| !f.trim().is_empty())
        .filter_map(|f| Path::new(&f.replace('\\', "/")).file_name().map(|n| n.to_string_lossy().to_lowercase()))
        .collect()
}

/// Every file under `dir`, keyed by lower-cased file name (all copies kept), so photos
/// can be found wherever they were moved to. Capped so a huge drive cannot hang the import.
fn index_folder(dir: &Path, control: &ImportControl, wanted: &HashSet<String>) -> AppResult<FileIndex> {
    const MAX_FILES: usize = 200_000;
    let mut index: FileIndex = HashMap::new();
    let mut files = 0usize;
    let mut spotted: HashSet<String> = HashSet::new();
    let mut recent: VecDeque<String> = VecDeque::new();
    let mut since_report = 0usize;
    let looking_for = wanted.len();
    let progress_line = |files: usize, folders: usize, spotted: usize, where_: String| {
        if looking_for > 0 {
            format!("{files} files in {folders} folders — spotted {spotted} of {looking_for} photos so far{where_}")
        } else {
            format!("{files} files in {folders} folders so far{where_}")
        }
    };
    let mut folders = 0usize;
    control.report("indexing", 0, 0, format!("Looking through {}", dir.display()));

    let stop = AtomicBool::new(false);
    let mut outcome: AppResult<()> = Ok(());
    walk_parallel(dir, WALK_WORKERS, &stop, |folder, entries| {
        if control.cancelled() {
            outcome = Err(cancelled_error());
            return false;
        }
        if control.skip_photos.load(Ordering::Relaxed) {
            index.clear();
            return false;
        }
        folders += 1;
        for (path, name) in entries {
            let key = name.to_lowercase();
            if wanted.contains(&key) && spotted.insert(key.clone()) {
                let shown = path.strip_prefix(dir).map(|r| r.display().to_string()).unwrap_or_else(|_| name.clone());
                push_recent(&mut recent, shown);
                since_report += 1;
            }
            index.entry(key).or_default().push(path);
            files += 1;
            if files >= MAX_FILES {
                return false;
            }
        }
        if folders % 5 == 0 || since_report >= 10 {
            since_report = 0;
            let shown = folder.strip_prefix(dir).map(|r| r.to_path_buf()).unwrap_or_else(|_| folder.to_path_buf());
            control.report_with("indexing", files, folders, progress_line(files, folders, spotted.len(), format!(" — in {}", shown.display())), spotted.len(), &recent);
        }
        true
    });
    outcome?;
    control.report_with("indexing", files, folders, progress_line(files, folders, spotted.len(), String::new()), spotted.len(), &recent);
    Ok(index)
}

/// Folder listings in flight at once. Network shares answer each listing with a round
/// trip, so overlapping them is where the speed comes from; local disks do not mind.
const WALK_WORKERS: usize = 16;
/// Photos read and resized at once. Reading is network-bound, resizing is CPU-bound.
fn photo_workers() -> usize {
    std::thread::available_parallelism().map(|n| n.get()).unwrap_or(4).clamp(2, 6)
}

/// Walk `dir` with several threads listing folders concurrently. For every folder,
/// `on_folder(folder, files)` runs on the calling thread with that folder's files
/// (name included); return false to stop early. Hidden entries, Synology `@eaDir`
/// and `#recycle` folders are skipped.
fn walk_parallel(dir: &Path, workers: usize, stop: &AtomicBool, mut on_folder: impl FnMut(&Path, Vec<(PathBuf, String)>) -> bool) {
    use std::sync::{mpsc, Condvar, Mutex};
    struct Queue { dirs: VecDeque<PathBuf>, pending: usize }
    let queue = Mutex::new(Queue { dirs: VecDeque::from([dir.to_path_buf()]), pending: 1 });
    let ready = Condvar::new();
    let (tx, rx) = mpsc::sync_channel::<(PathBuf, Vec<(PathBuf, String)>)>(workers * 4);

    std::thread::scope(|scope| {
        for _ in 0..workers {
            let tx = tx.clone();
            let (queue, ready) = (&queue, &ready);
            scope.spawn(move || loop {
                let next = {
                    let mut q = queue.lock().unwrap();
                    loop {
                        if stop.load(Ordering::Relaxed) || (q.dirs.is_empty() && q.pending == 0) {
                            return;
                        }
                        if let Some(d) = q.dirs.pop_front() {
                            break d;
                        }
                        q = ready.wait(q).unwrap();
                    }
                };
                let mut files = Vec::new();
                let mut subdirs = Vec::new();
                if let Ok(entries) = std::fs::read_dir(&next) {
                    for entry in entries.flatten() {
                        let name = entry.file_name().to_string_lossy().to_string();
                        if name.starts_with('.') || name == "#recycle" || name == "@eaDir" {
                            continue;
                        }
                        let path = entry.path();
                        let is_dir = entry.file_type().map(|t| t.is_dir()).unwrap_or_else(|_| path.is_dir());
                        if is_dir { subdirs.push(path) } else { files.push((path, name)) }
                    }
                }
                {
                    let mut q = queue.lock().unwrap();
                    q.pending += subdirs.len();
                    q.dirs.extend(subdirs);
                    q.pending -= 1;
                    ready.notify_all();
                }
                if tx.send((next, files)).is_err() {
                    return;
                }
            });
        }
        drop(tx);
        for (folder, files) in rx.iter() {
            if !on_folder(&folder, files) {
                stop.store(true, Ordering::Relaxed);
                ready.notify_all();
                // Drain so the workers can finish their current send and exit.
                for _ in rx.try_iter() {}
                break;
            }
        }
        stop.store(true, Ordering::Relaxed);
        ready.notify_all();
    });
}

/// Read, fingerprint and resize photos on several threads; `on_done(idx, result)` runs
/// on the calling thread as each finishes (not in order) and returns false to stop.
fn prepare_photos_parallel(
    jobs: Vec<(usize, PathBuf)>,
    stop: &AtomicBool,
    mut on_done: impl FnMut(usize, Result<(String, crate::media::ProcessedImage), String>) -> bool,
) {
    use std::sync::{mpsc, Mutex};
    let workers = photo_workers().min(jobs.len().max(1));
    let jobs = Mutex::new(jobs.into_iter());
    let (tx, rx) = mpsc::sync_channel(workers * 2);
    std::thread::scope(|scope| {
        for _ in 0..workers {
            let tx = tx.clone();
            let jobs = &jobs;
            scope.spawn(move || loop {
                if stop.load(Ordering::Relaxed) {
                    return;
                }
                let Some((idx, path)) = jobs.lock().unwrap().next() else { return };
                let result = crate::media::read_source(&path)
                    .and_then(|bytes| {
                        let hash = crate::media::fingerprint(&bytes);
                        crate::media::process_bytes(&bytes).map(|img| (hash, img))
                    })
                    .map_err(|e| match e {
                        AppError::Invalid(msg) => format!("{}: {msg}", path.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default()),
                        other => other.to_string(),
                    });
                if tx.send((idx, result)).is_err() {
                    return;
                }
            });
        }
        drop(tx);
        for (idx, result) in rx.iter() {
            if !on_done(idx, result) {
                stop.store(true, Ordering::Relaxed);
                for _ in rx.try_iter() {}
                break;
            }
        }
        stop.store(true, Ordering::Relaxed);
    });
}

/// Store a prepared photo once per distinct picture: returns the media id and whether
/// it was already in the tree (then it is just linked to another person).
fn store_prepared(conn: &Connection, hash: &str, img: &crate::media::ProcessedImage) -> AppResult<(i64, bool)> {
    if let Some(id) = media::find_by_hash(conn, hash)? {
        return Ok((id, true));
    }
    Ok((media::insert_with_hash(conn, img, Some(hash))?, false))
}

/// Lower-cased path components of a GEDCOM file reference, Windows or POSIX style.
fn ref_components(file: &str) -> Vec<String> {
    file.replace('\\', "/")
        .split('/')
        .map(|c| c.trim().to_lowercase())
        .filter(|c| !c.is_empty() && !c.ends_with(':'))
        .collect()
}

/// Among several files with the right name, choose the one whose folders best match
/// the original path. Identical copies (same size) tie and the shortest path wins;
/// otherwise prefer the larger file (originals over thumbnails). Returns a note when
/// the copies differ, so the report can say which one was used.
fn pick_candidate(original: &str, candidates: &[PathBuf]) -> (PathBuf, String) {
    if candidates.len() == 1 {
        return (candidates[0].clone(), String::new());
    }
    let want = ref_components(original);
    let want_dirs: Vec<&String> = want.iter().rev().skip(1).collect(); // parents, innermost first
    let score = |c: &PathBuf| -> usize {
        let parts: Vec<String> = c.parent().map(|p| p.components().map(|x| x.as_os_str().to_string_lossy().to_lowercase()).collect()).unwrap_or_default();
        parts.iter().rev().zip(want_dirs.iter()).take_while(|(a, b)| a == *b).count()
    };
    let size = |c: &PathBuf| std::fs::metadata(c).map(|m| m.len()).unwrap_or(0);
    let mut ranked: Vec<(&PathBuf, usize, u64)> = candidates.iter().map(|c| (c, score(c), size(c))).collect();
    let all_same_size = ranked.iter().all(|(_, _, sz)| *sz == ranked[0].2);
    ranked.sort_by(|a, b| b.1.cmp(&a.1).then(b.2.cmp(&a.2)).then(a.0.as_os_str().len().cmp(&b.0.as_os_str().len())));
    let best = ranked[0].0.clone();
    let note = if all_same_size {
        format!("{} identical copies in the folder", candidates.len())
    } else {
        let shown = best.parent().and_then(|p| p.file_name()).map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
        format!("{} different files share this name; used the one in “{}”", candidates.len(), shown)
    };
    (best, note)
}

fn lookup(index: &FileIndex, file: &str) -> Option<(PathBuf, String)> {
    let name = Path::new(&file.replace('\\', "/")).file_name()?.to_string_lossy().to_lowercase();
    index.get(&name).map(|c| pick_candidate(file, c))
}

fn join_notes(a: &str, b: &str) -> String {
    match (a.is_empty(), b.is_empty()) {
        (true, true) => String::new(),
        (false, true) => a.to_string(),
        (true, false) => b.to_string(),
        _ => format!("{a}; {b}"),
    }
}

struct PendingPhoto {
    person_id: i64,
    person_name: String,
    file: String,
    primary: bool,
    caption: String,
    date_text: String,
}

/// What an OBJE record says about one picture.
#[derive(Debug, Clone, Default)]
struct ObjRef {
    file: String,
    primary: bool,
    caption: String,
    date_text: String,
}

fn obj_ref(node: &Node) -> ObjRef {
    // 5.5.1 puts TITL under FILE; 5.5 and Legacy put it on the OBJE itself.
    let mut caption = node.value_of("TITL").trim().to_string();
    if caption.is_empty() {
        if let Some(f) = node.child("FILE") {
            caption = f.value_of("TITL").trim().to_string();
        }
    }
    let mut date_text = node.value_of("_DATE").trim().to_string();
    if date_text.is_empty() {
        date_text = node.value_of("DATE").trim().to_string();
    }
    ObjRef { file: object_file(node), primary: object_primary(node), caption, date_text }
}

struct Importer<'a> {
    conn: &'a Connection,
    roots: &'a [Node],
    base_dir: Option<&'a Path>,
    media_index: FileIndex,
    control: &'a ImportControl<'a>,
    notes: HashMap<String, String>,
    objects: HashMap<String, ObjRef>, // xref -> what the OBJE record says
    ids: HashMap<String, i64>,                // INDI xref -> person id
    pedigree: HashMap<(String, String), String>, // (indi, fam) -> relationship
    photos: Vec<PendingPhoto>,
    report: ImportReport,
    /// SOUR xref -> source id
    sources: HashMap<String, i64>,
    /// REPO xref -> repository name
    repos: HashMap<String, String>,
}

impl<'a> Importer<'a> {
    fn new(conn: &'a Connection, roots: &'a [Node], base_dir: Option<&'a Path>, media_index: FileIndex, control: &'a ImportControl<'a>) -> Self {
        let notes = roots
            .iter()
            .filter(|r| r.tag == "NOTE")
            .filter_map(|r| r.xref.clone().map(|x| (x, r.value.clone())))
            .collect();
        let objects = roots
            .iter()
            .filter(|r| r.tag == "OBJE")
            .filter_map(|r| r.xref.clone().map(|x| (x, obj_ref(r))))
            .collect();
        let repos = roots
            .iter()
            .filter(|r| r.tag == "REPO")
            .filter_map(|r| r.xref.clone().map(|x| (x, r.value_of("NAME").trim().to_string())))
            .collect();
        Importer { conn, roots, base_dir, media_index, control, notes, objects, ids: HashMap::new(), pedigree: HashMap::new(), photos: vec![], report: ImportReport::default(), sources: HashMap::new(), repos }
    }

    fn run(mut self) -> AppResult<ImportReport> {
        let srcs: Vec<&Node> = self.roots.iter().filter(|r| r.tag == "SOUR").collect();
        for r in srcs {
            if let Err(e) = self.source(r) {
                self.warn(format!("Skipped a source ({}): {e}", r.xref.clone().unwrap_or_default()));
            }
        }
        let people: Vec<&Node> = self.roots.iter().filter(|r| r.tag == "INDI").collect();
        let total = people.len();
        for (i, r) in people.into_iter().enumerate() {
            if i % 50 == 0 {
                if self.control.cancelled() {
                    return Err(cancelled_error());
                }
                self.control.report("people", i, total, format!("Adding people: {i} of {total}"));
            }
            if let Err(e) = self.person(r) {
                self.warn(format!("Skipped a person ({}): {e}", r.xref.clone().unwrap_or_default()));
            }
        }
        let fams: Vec<&Node> = self.roots.iter().filter(|r| r.tag == "FAM").collect();
        let total = fams.len();
        for (i, r) in fams.into_iter().enumerate() {
            if i % 50 == 0 {
                if self.control.cancelled() {
                    return Err(cancelled_error());
                }
                self.control.report("families", i, total, format!("Linking families: {i} of {total}"));
            }
            if let Err(e) = self.family(r) {
                self.warn(format!("Skipped a family ({}): {e}", r.xref.clone().unwrap_or_default()));
            }
        }
        self.import_photos()?;
        Ok(self.report)
    }

    fn warn(&mut self, msg: String) {
        if self.report.warnings.len() < 50 {
            self.report.warnings.push(msg);
        }
    }

    fn note_text(&self, node: &Node) -> String {
        let mut parts: Vec<String> = Vec::new();
        for n in node.children_tagged("NOTE") {
            let text = match n.pointer() {
                Some(p) => self.notes.get(p).cloned().unwrap_or_default(),
                None => n.value.clone(),
            };
            let text = text.trim().to_string();
            if !text.is_empty() {
                parts.push(text);
            }
        }
        parts.join("\n\n")
    }

    /// Web links anywhere under the person: Legacy's Find a Grave and FamilySearch tags,
    /// our own _LINK, and generic URL-ish tags. IDs without an address get one built.
    fn links_for(&mut self, person_id: i64, r: &Node) {
        let mut found: Vec<(String, String)> = Vec::new();
        let mut fs_id = String::new();
        let mut fg_id = String::new();
        fn walk(n: &Node, found: &mut Vec<(String, String)>, fs_id: &mut String, fg_id: &mut String) {
            for c in &n.children {
                let v = c.value.trim();
                match c.tag.as_str() {
                    "_LINK" | "_FGLINK" | "_FSLINK" | "_URL" | "_WEB" | "_WEBTAG" | "WWW" | "URL" | "_LINKS" => {
                        let url = if v.is_empty() { c.value_of("URL").trim().to_string() } else { v.to_string() };
                        if url.to_ascii_lowercase().starts_with("http") || url.to_ascii_lowercase().starts_with("www.") {
                            let label = {
                                let l = c.value_of("_LABEL").trim();
                                if l.is_empty() { c.value_of("TITL").trim() } else { l }
                            };
                            found.push((url, label.to_string()));
                        }
                    }
                    "_FSFTID" | "_FSID" if !v.is_empty() => *fs_id = v.to_string(),
                    "_FGRAVE" | "_FGID" if !v.is_empty() && v.chars().all(|ch| ch.is_ascii_digit()) => *fg_id = v.to_string(),
                    _ => {}
                }
                if v.to_ascii_lowercase().starts_with("http") && c.tag.starts_with('_') && !matches!(c.tag.as_str(), "_LINK" | "_FGLINK" | "_FSLINK" | "_URL" | "_WEB" | "_WEBTAG" | "_LINKS") {
                    found.push((v.to_string(), String::new()));
                }
                walk(c, found, fs_id, fg_id);
            }
        }
        walk(r, &mut found, &mut fs_id, &mut fg_id);
        if !fs_id.is_empty() && !found.iter().any(|(u, _)| u.contains("familysearch.org")) {
            found.push((format!("https://www.familysearch.org/tree/person/details/{fs_id}"), "FamilySearch".into()));
        }
        if !fg_id.is_empty() && !found.iter().any(|(u, _)| u.contains("findagrave.com")) {
            found.push((format!("https://www.findagrave.com/memorial/{fg_id}"), "Find a Grave".into()));
        }
        for (url, label) in found {
            match links::add(self.conn, person_id, &url, &label) {
                Ok(_) => self.report.links += 1,
                Err(e) => self.warn(format!("Skipped a web link ({url}): {e}")),
            }
        }
    }

    /// A level-0 SOUR record: the description of a book, census, certificate, website.
    fn source(&mut self, r: &Node) -> AppResult<()> {
        let Some(xref) = r.xref.clone() else { return Ok(()) };
        let mut title = r.value_of("TITL").trim().to_string();
        if title.is_empty() {
            title = r.value_of("ABBR").trim().to_string();
        }
        if title.is_empty() {
            title = format!("Untitled source ({xref})");
        }
        let repository = match r.child("REPO") {
            Some(repo) => match repo.pointer() {
                Some(p) => self.repos.get(p).cloned().unwrap_or_default(),
                None => repo.value.trim().to_string(),
            },
            None => String::new(),
        };
        let mut notes = self.note_text(r);
        let text = r.value_of("TEXT").trim();
        if !text.is_empty() {
            notes = join_notes(&notes, text);
        }
        let input = SourceInput {
            title,
            author: r.value_of("AUTH").trim().to_string(),
            publication: r.value_of("PUBL").trim().to_string(),
            repository,
            notes,
        };
        let id = sources::create(self.conn, &input)?;
        self.sources.insert(xref, id);
        self.report.sources += 1;
        Ok(())
    }

    /// Every SOUR citation directly under `node`, attached to the given owner.
    fn cite_all(&mut self, owner_type: &str, owner_id: i64, node: &Node) {
        let cites: Vec<&Node> = node.children_tagged("SOUR").collect();
        for c in cites {
            let source_id = match c.pointer() {
                Some(p) => match self.sources.get(p) {
                    Some(id) => *id,
                    None => {
                        self.warn(format!("A fact points at source {p}, which is not in the file."));
                        continue;
                    }
                },
                None => {
                    // Inline source: the value is the description itself.
                    let title = c.value.trim();
                    if title.is_empty() {
                        continue;
                    }
                    match sources::find_by_title(self.conn, title) {
                        Ok(Some(id)) => id,
                        _ => match sources::create(self.conn, &SourceInput { title: title.to_string(), ..Default::default() }) {
                            Ok(id) => {
                                self.report.sources += 1;
                                id
                            }
                            Err(e) => {
                                self.warn(format!("Could not add an inline source: {e}"));
                                continue;
                            }
                        },
                    }
                }
            };
            let quality = c.value_of("QUAY").trim().parse::<i64>().ok().filter(|q| (0..=3).contains(q));
            let mut quote = String::new();
            let mut date_text = String::new();
            for data in c.children_tagged("DATA") {
                for t in data.children_tagged("TEXT") {
                    quote = join_notes(&quote, t.value.trim());
                }
                if date_text.is_empty() {
                    date_text = data.value_of("DATE").trim().to_string();
                }
            }
            for t in c.children_tagged("TEXT") {
                quote = join_notes(&quote, t.value.trim());
            }
            let input = CitationInput { source_id, page: c.value_of("PAGE").trim().to_string(), quality, quote, date_text, notes: self.note_text(c) };
            match sources::cite(self.conn, owner_type, owner_id, &input) {
                Ok(_) => self.report.citations += 1,
                Err(e) => self.warn(format!("Could not add a citation: {e}")),
            }
        }
    }

    fn person(&mut self, r: &Node) -> AppResult<()> {
        let xref = r.xref.clone().unwrap_or_default();
        let names: Vec<&Node> = r.children_tagged("NAME").collect();
        let is_birth_name = |n: &&Node| matches!(n.value_of("TYPE").trim().to_ascii_lowercase().as_str(), "maiden" | "birth");
        // The name they went by: the first one that is not marked as a maiden/birth name.
        let primary = names.iter().find(|n| !is_birth_name(n)).or(names.first()).copied();
        let (mut given, mut surname) = primary.map(split_name).unwrap_or_default();
        if let Some(n) = primary {
            if !n.value_of("GIVN").trim().is_empty() {
                given = n.value_of("GIVN").trim().to_string();
            }
            if !n.value_of("SURN").trim().is_empty() {
                surname = n.value_of("SURN").trim().to_string();
            }
        }
        let nickname = names.iter().map(|n| n.value_of("NICK").trim()).find(|v| !v.is_empty()).unwrap_or("").to_string();
        // NPFX is the standard name prefix; Legacy and others also write TITL under NAME.
        let title = primary
            .map(|n| {
                let t = n.value_of("NPFX").trim();
                if t.is_empty() { n.value_of("TITL").trim().to_string() } else { t.to_string() }
            })
            .unwrap_or_default();
        let sex = match r.value_of("SEX").trim().to_ascii_uppercase().chars().next() {
            Some('M') => "male",
            Some('F') => "female",
            _ => "unknown",
        };
        let mut maiden = names
            .iter()
            .find(|n| matches!(n.value_of("TYPE").trim().to_ascii_lowercase().as_str(), "maiden" | "birth"))
            .map(|n| split_name(n).1)
            .unwrap_or_default();
        if maiden.is_empty() && sex == "female" && names.len() > 1 {
            let second = split_name(names[1]).1;
            if !second.is_empty() && second != surname {
                maiden = second;
            }
        }
        let notes = self.note_text(r);
        if !notes.is_empty() {
            self.report.notes += 1;
        }

        let has_death = r.child("DEAT").is_some() || r.child("BURI").is_some() || r.child("CREM").is_some();
        let birth_year = r.child("BIRT").map(|b| crate::dates::parse_date(b.value_of("DATE"))).and_then(|d| d.sort).map(|s| (s / 10_000) as i32);
        let this_year = chrono::Utc::now().format("%Y").to_string().parse::<i32>().unwrap_or(2026);
        let is_living = !has_death && birth_year.map(|y| this_year - y < 110).unwrap_or(true);

        let input = PersonInput {
            given_names: if given.is_empty() && surname.is_empty() { format!("Unknown ({xref})") } else { given },
            surname,
            title,
            maiden_name: maiden,
            nickname,
            sex: sex.into(),
            is_living,
            notes,
        };
        let display_name = format!("{} {}", input.given_names, input.surname).trim().to_string();
        let id = people::create(self.conn, &input)?;
        self.ids.insert(xref.clone(), id);
        self.report.people += 1;
        self.cite_all("person", id, r);
        for n in &names {
            self.cite_all("person", id, n);
        }
        let research = r.value_of("_RESEARCH").trim();
        if !research.is_empty() {
            people::update_research_notes(self.conn, id, research)?;
        }
        self.links_for(id, r);

        for child in &r.children {
            if let Some((kind, label)) = person_event_kind(child) {
                self.event("person", id, kind, label, child)?;
            }
        }

        for famc in r.children_tagged("FAMC") {
            if let Some(f) = famc.pointer() {
                let rel = match famc.value_of("PEDI").trim().to_ascii_lowercase().as_str() {
                    "adopted" => "adopted",
                    "foster" => "foster",
                    "step" => "step",
                    _ => "biological",
                };
                self.pedigree.insert((xref.clone(), f.to_string()), rel.to_string());
            }
        }

        let mut first = true;
        for obje in r.children_tagged("OBJE") {
            let mut o = match obje.pointer() {
                Some(p) => match self.objects.get(p) {
                    Some(o) => o.clone(),
                    None => continue,
                },
                None => obj_ref(obje),
            };
            if o.file.is_empty() {
                continue;
            }
            // A pointer OBJE can still carry its own caption or _PRIM next to the pointer.
            let local = obj_ref(obje);
            if !local.caption.is_empty() { o.caption = local.caption; }
            if !local.date_text.is_empty() { o.date_text = local.date_text; }
            let primary = o.primary || local.primary || first;
            self.photos.push(PendingPhoto { person_id: id, person_name: display_name.clone(), file: o.file, primary, caption: o.caption, date_text: o.date_text });
            first = false;
        }
        Ok(())
    }

    fn event(&mut self, owner_type: &str, owner_id: i64, kind: &str, label: String, node: &Node) -> AppResult<()> {
        let value = node.value.trim();
        let description = if value.is_empty() || value.eq_ignore_ascii_case("Y") { String::new() } else { value.to_string() };
        let mut place = node.value_of("PLAC").trim().to_string();
        if place.is_empty() {
            if let Some(addr) = node.child("ADDR") {
                place = addr.value.replace('\n', ", ");
            }
        }
        let mut date = node.value_of("DATE").trim();
        if date.len() > 2 && date.starts_with('(') && date.ends_with(')') {
            date = date[1..date.len() - 1].trim();
        }
        let notes = self.note_text(node);
        if date.is_empty() && place.is_empty() && description.is_empty() && notes.is_empty() && !matches!(kind, "birth" | "death" | "marriage") {
            return Ok(());
        }
        if date.is_empty() && place.is_empty() && description.is_empty() && notes.is_empty() && kind != "death" {
            return Ok(());
        }
        let cause = node.value_of("CAUS").trim();
        let notes = if cause.is_empty() { notes } else if notes.is_empty() { format!("Cause: {cause}") } else { format!("Cause: {cause}\n\n{notes}") };
        let eid = events::create(self.conn, owner_type, owner_id, &EventInput { kind: kind.into(), label, date_text: date.into(), place, description, notes })?;
        self.report.events += 1;
        self.cite_all("event", eid, node);
        Ok(())
    }

    fn family(&mut self, r: &Node) -> AppResult<()> {
        let xref = r.xref.clone().unwrap_or_default();
        let lookup = |tag: &str| r.child(tag).and_then(|n| n.pointer()).and_then(|p| self.ids.get(p).copied());
        let (p1, p2) = (lookup("HUSB"), lookup("WIFE"));
        let children: Vec<(String, i64)> = r
            .children_tagged("CHIL")
            .filter_map(|c| c.pointer().and_then(|p| self.ids.get(p).map(|id| (p.to_string(), *id))))
            .collect();
        if p1.is_none() && p2.is_none() {
            if children.is_empty() {
                return Ok(());
            }
            self.warn(format!("Family {xref} has children but no parents; its {} children were left unlinked.", children.len()));
            return Ok(());
        }
        let fid = families::create(self.conn, p1, p2)?;
        self.report.families += 1;
        self.cite_all("family", fid, r);
        for (child_xref, child_id) in children {
            let rel = self.pedigree.get(&(child_xref.clone(), xref.clone())).cloned().unwrap_or_else(|| "biological".into());
            if let Err(e) = families::add_child(self.conn, fid, child_id, &rel) {
                self.warn(format!("Could not link child {child_xref} to family {xref}: {e}"));
            }
        }
        let notes = self.note_text(r);
        if !notes.is_empty() {
            families::update_notes(self.conn, fid, &notes)?;
            self.report.notes += 1;
        }
        for child in &r.children {
            if let Some((kind, label)) = family_event_kind(child) {
                self.event("family", fid, kind, label, child)?;
            }
        }
        Ok(())
    }

    fn import_photos(&mut self) -> AppResult<()> {
        let pending = std::mem::take(&mut self.photos);
        if pending.is_empty() {
            return Ok(());
        }
        // Work out up front which photos we can actually find, so the UI can say so.
        let resolved: Vec<(PendingPhoto, Option<(PathBuf, String)>)> = pending.into_iter().map(|p| { let r = self.resolve_file(&p.file); (p, r) }).collect();
        let total = resolved.len();
        let matched = resolved.iter().filter(|(_, r)| r.is_some()).count();
        (self.control.progress)(ImportProgress {
            phase: "matching".into(), done: 0, total,
            detail: if matched == 0 { format!("None of the {total} photos were found.") } else { format!("Found {matched} of {total} photos.") },
            matched: Some(matched), spotted: matched, recent: vec![],
        });
        // Photos we cannot find are settled now; the rest go through the parallel pipeline.
        let mut jobs: Vec<(usize, PathBuf)> = Vec::new();
        let mut items: Vec<(PendingPhoto, Option<(PathBuf, String)>)> = Vec::with_capacity(total);
        for (i, (p, hit)) in resolved.into_iter().enumerate() {
            if let Some((path, _)) = &hit {
                jobs.push((i, path.clone()));
            }
            items.push((p, hit));
        }
        let mut done_flags = vec![false; total];
        let mut recent: VecDeque<String> = VecDeque::new();
        let mut processed = 0usize;
        let mut cancelled = false;
        let mut skipped = false;
        let mut results: Vec<Option<Result<(String, crate::media::ProcessedImage), String>>> = (0..total).map(|_| None).collect();
        let stop = AtomicBool::new(false);
        let control = self.control;
        prepare_photos_parallel(jobs, &stop, |idx, result| {
            if control.cancelled() {
                cancelled = true;
                return false;
            }
            if control.skip_photos.load(Ordering::Relaxed) {
                skipped = true;
                return false;
            }
            processed += 1;
            if let Ok((_, _)) = &result {
                let (p, hit) = &items[idx];
                let file = hit.as_ref().and_then(|(path, _)| path.file_name()).map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
                push_recent(&mut recent, format!("{} — {}", p.person_name, file));
            }
            results[idx] = Some(result);
            done_flags[idx] = true;
            if processed % 5 == 0 {
                control.report_with("photos", processed, total, format!("Adding photos: {processed} of {total}"), 0, &recent);
            }
            true
        });
        if cancelled {
            return Err(cancelled_error());
        }
        if skipped {
            let left = items.iter().enumerate().filter(|(i, (_, hit))| hit.is_some() && !done_flags[*i]).count();
            self.warn(format!("Stopped adding photos at your request; {left} were left out."));
        }
        for (i, (p, hit)) in items.into_iter().enumerate() {
            let Some((path, note)) = hit else {
                self.report.photos_missing += 1;
                missing_photos::add(self.conn, p.person_id, &p.file, p.primary, "not found")?;
                self.report.photos_not_found.push(PhotoOutcome { person: p.person_name, file: p.file, reason: "not found".into() });
                continue;
            };
            let Some(result) = results[i].take() else {
                self.report.photos_missing += 1;
                missing_photos::add(self.conn, p.person_id, &p.file, p.primary, "skipped")?;
                self.report.photos_not_found.push(PhotoOutcome { person: p.person_name, file: p.file, reason: "skipped at your request".into() });
                continue;
            };
            match result.map_err(AppError::Other).and_then(|(hash, img)| {
                let (mid, existed) = store_prepared(self.conn, &hash, &img)?;
                media::link(self.conn, mid, "person", p.person_id)?;
                if p.primary {
                    media::set_profile(self.conn, p.person_id, Some(mid))?;
                }
                if !existed && (!p.caption.is_empty() || !p.date_text.is_empty()) {
                    media::update(self.conn, mid, &p.caption, &p.date_text)?;
                }
                Ok(existed)
            }) {
                Ok(existed) => {
                    self.report.photos_added += 1;
                    if existed {
                        self.report.photos_deduplicated += 1;
                    }
                    let reason = join_notes(&note, if existed { "same picture as one already stored, linked instead of copied" } else { "" });
                    self.report.photos_found.push(PhotoOutcome { person: p.person_name, file: path.to_string_lossy().to_string(), reason });
                }
                Err(e) => {
                    self.report.photos_missing += 1;
                    missing_photos::add(self.conn, p.person_id, &p.file, p.primary, &format!("could not be read: {e}"))?;
                    self.report.photos_not_found.push(PhotoOutcome { person: p.person_name, file: p.file, reason: format!("could not be read: {e}") });
                }
            }
        }
        Ok(())
    }

    /// Absolute path, path relative to the .ged file, the file name next to it,
    /// or the same file name anywhere under the chosen photo folder.
    fn resolve_file(&self, file: &str) -> Option<(PathBuf, String)> {
        let cleaned = file.trim().replace('\\', "/");
        if let Some(hit) = lookup(&self.media_index, &cleaned) {
            return Some(hit);
        }
        let candidates: Vec<PathBuf> = {
            let mut v = vec![PathBuf::from(&cleaned)];
            if let Some(base) = self.base_dir {
                v.push(base.join(&cleaned));
                if let Some(name) = Path::new(&cleaned).file_name() {
                    v.push(base.join(name));
                    v.push(base.join("Media").join(name));
                }
            }
            v
        };
        candidates.into_iter().find(|c| c.is_file()).map(|p| (p, String::new()))
    }
}

fn object_file(node: &Node) -> String {
    node.value_of("FILE").trim().to_string()
}

fn object_primary(node: &Node) -> bool {
    node.children.iter().any(|c| c.tag == "_PRIM" && c.value.trim().eq_ignore_ascii_case("Y"))
}

/// "John Henry /Smith/ Jr" -> ("John Henry", "Smith Jr"); without slashes the last word is the surname.
fn split_name(name: &Node) -> (String, String) {
    let raw = name.value.trim();
    if let (Some(a), Some(b)) = (raw.find('/'), raw.rfind('/')) {
        if b > a {
            let given = raw[..a].trim().to_string();
            let surname = raw[a + 1..b].trim().to_string();
            let suffix = raw[b + 1..].trim();
            let surname = if suffix.is_empty() { surname } else { format!("{surname} {suffix}") };
            return (given, surname.trim().to_string());
        }
    }
    let mut words: Vec<&str> = raw.split_whitespace().collect();
    if words.len() > 1 {
        let surname = words.pop().unwrap().to_string();
        (words.join(" "), surname)
    } else {
        (raw.to_string(), String::new())
    }
}

fn person_event_kind(node: &Node) -> Option<(&'static str, String)> {
    let kind = match node.tag.as_str() {
        "BIRT" => "birth",
        "CHR" | "BAPM" | "CHRA" => "christening",
        "DEAT" => "death",
        "BURI" | "CREM" => "burial",
        "OCCU" => "occupation",
        "RESI" => "residence",
        "EDUC" | "GRAD" => "education",
        "MILI" | "_MILT" | "_MILI" => "military",
        "IMMI" | "EMIG" | "NATU" => "immigration",
        "EVEN" | "FACT" | "RETI" | "PROB" | "WILL" | "CENS" | "RELI" | "CONF" => "custom",
        _ => return None,
    };
    let label = if kind == "custom" {
        let t = node.value_of("TYPE").trim();
        if !t.is_empty() {
            t.to_string()
        } else {
            match node.tag.as_str() {
                "RETI" => "Retirement",
                "PROB" => "Probate",
                "WILL" => "Will",
                "CENS" => "Census",
                "RELI" => "Religion",
                "CONF" => "Confirmation",
                _ => "Event",
            }
            .to_string()
        }
    } else {
        String::new()
    };
    Some((kind, label))
}

fn family_event_kind(node: &Node) -> Option<(&'static str, String)> {
    let kind = match node.tag.as_str() {
        "MARR" => "marriage",
        "ENGA" | "MARB" | "MARL" => "engagement",
        "DIV" | "ANUL" => "divorce",
        "_SEPR" | "DIVF" => "separation",
        "EVEN" => "custom",
        _ => return None,
    };
    let label = if kind == "custom" {
        let t = node.value_of("TYPE").trim();
        if t.is_empty() { "Event".to_string() } else { t.to_string() }
    } else {
        String::new()
    };
    Some((kind, label))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::test_db;

    const SAMPLE: &str = "0 HEAD\n1 SOUR FTM\n1 CHAR UTF-8\n\
0 @I1@ INDI\n1 NAME John Henry /Smith/ Jr\n2 NICK Jack\n2 TITL Dr\n1 SEX M\n1 _FGRAVE 12345\n1 _FSFTID KWC1-ABC\n1 _FSLINK https://www.familysearch.org/tree/person/details/KWC1-ABC\n1 BIRT\n2 DATE 12 MAR 1890\n2 PLAC Boston, MA\n2 SOUR @S1@\n3 PAGE sheet 4\n3 QUAY 3\n3 DATA\n4 TEXT John, age 10\n1 SOUR Family bible\n1 DEAT\n2 DATE ABT 1960\n1 OCCU Carpenter\n2 DATE BET 1910 AND 1920\n1 NOTE @N1@\n1 FAMS @F1@\n\
0 @I2@ INDI\n1 NAME Mary /Jones/\n2 TYPE maiden\n1 NAME Mary /Smith/\n1 SEX F\n1 BIRT\n2 DATE 1892\n1 FAMS @F1@\n\
0 @I3@ INDI\n1 NAME Anne /Smith/\n1 SEX F\n1 BIRT\n2 DATE 3 JUN 1915\n1 FAMC @F1@\n2 PEDI adopted\n1 NOTE Inline note line one\n2 CONT line two\n\
0 @I4@ INDI\n1 NAME Bob /Smith/\n1 SEX M\n1 FAMC @F1@\n1 EVEN\n2 TYPE Retirement party\n2 DATE 1980\n\
0 @F1@ FAM\n1 HUSB @I1@\n1 WIFE @I2@\n1 CHIL @I3@\n1 CHIL @I4@\n1 MARR\n2 DATE 5 MAY 1912\n2 PLAC Salem, MA\n1 NOTE Married in the rain\n\
0 @N1@ NOTE He built boats.\n1 CONT Loved the sea.\n\
0 @S1@ SOUR\n1 TITL Census 1900\n1 AUTH US Government\n1 REPO @R1@\n0 @R1@ REPO\n1 NAME National Archives\n0 TRLR\n";

    #[test]
    fn imports_people_families_events_and_notes() {
        let db = test_db();
        let report = import_text(&db, SAMPLE, None, None, &silent()).unwrap();
        assert_eq!(report.people, 4);
        assert_eq!(report.families, 1);
        assert_eq!(report.sources, 2, "the SOUR record plus the inline 'Family bible'");
        assert_eq!(report.links, 2, "Find a Grave built from the id, FamilySearch from the link (the id is not repeated)");
        let john_full = people::get(&db.conn, people::list(&db.conn, "John").unwrap()[0].id).unwrap();
        assert_eq!(john_full.title, "Dr");
        let john_links = links::list_for(&db.conn, john_full.id).unwrap();
        assert_eq!(john_links.iter().map(|l| l.url.as_str()).collect::<Vec<_>>(), vec!["https://www.familysearch.org/tree/person/details/KWC1-ABC", "https://www.findagrave.com/memorial/12345"]);
        assert_eq!(report.citations, 2);
        let john_id = people::list(&db.conn, "John").unwrap()[0].id;
        let cites = sources::for_person(&db.conn, john_id).unwrap();
        assert_eq!(cites.len(), 2);
        let birth = cites.iter().find(|c| c.owner_type == "event").unwrap();
        assert_eq!((birth.source_title.as_str(), birth.page.as_str(), birth.quality, birth.quote.as_str()), ("Census 1900", "sheet 4", Some(3), "John, age 10"));
        assert_eq!(cites.iter().find(|c| c.owner_type == "person").unwrap().source_title, "Family bible");
        let srcs = sources::list(&db.conn, "").unwrap();
        assert_eq!(srcs[0].title, "Census 1900");
        assert_eq!(srcs[0].author, "US Government");
        assert_eq!(srcs[0].repository, "National Archives");
        assert_eq!(report.notes, 3);
        assert!(report.warnings.is_empty(), "{:?}", report.warnings);

        let all = people::list(&db.conn, "").unwrap();
        let john = all.iter().find(|p| p.given_names == "John Henry").unwrap();
        assert_eq!(john.surname, "Smith Jr");
        assert_eq!(john.sex, "male");
        assert!(!john.is_living);
        assert_eq!(john.birth_display, "12 Mar 1890");
        assert_eq!(john.death_display, "about 1960");
        let full = people::get(&db.conn, john.id).unwrap();
        assert_eq!(full.nickname, "Jack");
        assert_eq!(full.notes, "He built boats.\nLoved the sea.");
        let ev = events::list(&db.conn, "person", john.id).unwrap();
        let occ = ev.iter().find(|e| e.kind == "occupation").unwrap();
        assert_eq!(occ.description, "Carpenter");
        assert_eq!(occ.date_display, "between 1910 and 1920");

        let mary = all.iter().find(|p| p.given_names == "Mary").unwrap();
        let mary_full = people::get(&db.conn, mary.id).unwrap();
        assert_eq!(mary_full.maiden_name, "Jones");
        assert!(!mary.is_living, "born 1892 with no death recorded: treated as deceased by the 110-year rule");

        let anne = all.iter().find(|p| p.given_names == "Anne").unwrap();
        assert_eq!(people::get(&db.conn, anne.id).unwrap().notes, "Inline note line one\nline two");
        let fams = families::for_child(&db.conn, anne.id).unwrap();
        assert_eq!(fams.len(), 1);
        assert_eq!(fams[0].children.iter().find(|c| c.person.id == anne.id).unwrap().relationship, "adopted");
        assert_eq!(fams[0].partner1.as_ref().unwrap().id, john.id);
        assert_eq!(fams[0].events[0].kind, "marriage");
        assert_eq!(fams[0].events[0].place, "Salem, MA");
        assert_eq!(fams[0].notes, "Married in the rain");

        let bob = all.iter().find(|p| p.given_names == "Bob").unwrap();
        let bob_ev = events::list(&db.conn, "person", bob.id).unwrap();
        assert_eq!(bob_ev[0].kind, "custom");
        assert_eq!(bob_ev[0].label, "Retirement party");
    }

    #[test]
    fn mary_born_1892_is_not_living() {
        // Sanity on the 110-year rule: 2026 - 1892 = 134.
        let db = test_db();
        import_text(&db, SAMPLE, None, None, &silent()).unwrap();
        let mary = people::list(&db.conn, "Mary").unwrap().remove(0);
        assert!(!mary.is_living);
    }

    #[test]
    fn name_splitting() {
        let n = |v: &str| Node { tag: "NAME".into(), xref: None, value: v.into(), children: vec![] };
        assert_eq!(split_name(&n("John /Smith/")), ("John".into(), "Smith".into()));
        assert_eq!(split_name(&n("/Smith/")), ("".into(), "Smith".into()));
        assert_eq!(split_name(&n("John Smith")), ("John".into(), "Smith".into()));
        assert_eq!(split_name(&n("Madonna")), ("Madonna".into(), "".into()));
    }

    #[test]
    fn imports_photos_next_to_the_file() {
        let dir = std::env::temp_dir().join(format!("ftree-ged-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("john.png"), crate::media::test_png(300, 200)).unwrap();
        let ged = "0 HEAD\n1 CHAR UTF-8\n0 @I1@ INDI\n1 NAME John /Smith/\n1 OBJE\n2 FILE C:\\Users\\old\\Pictures\\john.png\n1 OBJE @O1@\n0 @O1@ OBJE\n1 FILE missing.jpg\n0 TRLR\n";
        let db = test_db();
        let report = import_text(&db, ged, Some(&dir), None, &silent()).unwrap();
        assert_eq!(report.photos_added, 1);
        assert_eq!(report.photos_missing, 1);
        assert_eq!(report.photos_found.len(), 1);
        assert_eq!(report.photos_found[0].person, "John Smith");
        assert!(report.photos_found[0].file.ends_with("john.png"));
        assert_eq!(report.photos_not_found[0].file, "missing.jpg");
        assert_eq!(report.photos_not_found[0].reason, "not found");
        let john = people::list(&db.conn, "").unwrap().remove(0);
        assert!(john.profile_media_id.is_some());
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn finds_photos_by_name_under_a_chosen_folder() {
        let dir = std::env::temp_dir().join(format!("ftree-gedmedia-{}", std::process::id()));
        let deep = dir.join("Pictures").join("Old Albums");
        std::fs::create_dir_all(&deep).unwrap();
        std::fs::create_dir_all(dir.join("#recycle")).unwrap();
        std::fs::write(deep.join("Grandma.PNG"), crate::media::test_png(120, 80)).unwrap();
        std::fs::write(dir.join("#recycle").join("gone.png"), crate::media::test_png(10, 10)).unwrap();
        let ged = "0 HEAD\n1 CHAR UTF-8\n0 @I1@ INDI\n1 NAME Ann /Lee/\n1 OBJE\n2 FILE Z:\\Media\\grandma.png\n1 OBJE\n2 FILE Z:\\Media\\gone.png\n0 TRLR\n";
        let db = test_db();
        let report = import_text(&db, ged, None, Some(&dir), &silent()).unwrap();
        assert_eq!(report.photos_added, 1, "case-insensitive match in a subfolder");
        assert_eq!(report.photos_missing, 1, "recycle bins are not searched");
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn duplicate_names_prefer_matching_folders_and_identical_pictures_are_stored_once() {
        let dir = std::env::temp_dir().join(format!("ftree-dupes-{}", std::process::id()));
        let good = dir.join("Pictures").join("Album1952");
        let backup = dir.join("Backup of Pictures").join("Album1952");
        let other = dir.join("Misc");
        for d in [&good, &backup, &other] { std::fs::create_dir_all(d).unwrap(); }
        let picture = crate::media::test_png(200, 150);
        std::fs::write(good.join("scan001.jpg"), &picture).unwrap();       // the right one
        std::fs::write(backup.join("scan001.jpg"), &picture).unwrap();     // identical copy
        std::fs::write(other.join("scan001.jpg"), crate::media::test_png(20, 20)).unwrap(); // a different file with the same name
        std::fs::write(other.join("mum.png"), &picture).unwrap();          // same picture under another name
        let ged = "0 HEAD\n1 CHAR UTF-8\n\
0 @I1@ INDI\n1 NAME Ann /Lee/\n1 OBJE\n2 FILE C:\\Old\\Pictures\\Album1952\\scan001.jpg\n\
0 @I2@ INDI\n1 NAME Bob /Lee/\n1 OBJE\n2 FILE C:\\Old\\Misc\\mum.png\n0 TRLR\n";
        let db = test_db();
        let report = import_text(&db, ged, None, Some(&dir), &silent()).unwrap();
        assert_eq!(report.photos_added, 2);
        assert_eq!(report.photos_deduplicated, 1, "Bob's mum.png is the same picture as Ann's scan");
        let ann = &report.photos_found[0];
        assert!(ann.file.replace('\\', "/").ends_with("Pictures/Album1952/scan001.jpg"), "{}", ann.file);
        assert!(ann.reason.contains("3 different files share this name"), "{}", ann.reason);
        let rows: i64 = db.conn.query_row("SELECT COUNT(*) FROM media", [], |r| r.get(0)).unwrap();
        assert_eq!(rows, 1, "one stored picture linked to two people");
        let links: i64 = db.conn.query_row("SELECT COUNT(*) FROM media_link", [], |r| r.get(0)).unwrap();
        assert_eq!(links, 2);
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn missing_photos_can_be_found_later_in_another_folder() {
        let db = test_db();
        let ged = "0 HEAD\n1 CHAR UTF-8\n0 @I1@ INDI\n1 NAME Ann /Lee/\n1 OBJE\n2 FILE Z:\\Media\\ann.png\n1 OBJE\n2 FILE Z:\\Media\\never.png\n0 TRLR\n";
        let report = import_text(&db, ged, None, None, &silent()).unwrap();
        assert_eq!(report.photos_missing, 2);
        assert_eq!(missing_photos::open_count(&db.conn).unwrap(), 2);

        let dir = std::env::temp_dir().join(format!("ftree-again-{}", std::process::id()));
        std::fs::create_dir_all(dir.join("sub")).unwrap();
        std::fs::write(dir.join("sub").join("ANN.png"), crate::media::test_png(50, 40)).unwrap();
        let found = find_missing_photos(&db, &dir, &silent()).unwrap();
        assert_eq!(found.found.len(), 1);
        assert_eq!(found.not_found.len(), 1);
        assert_eq!(found.remaining, 1);
        let ann = people::list(&db.conn, "").unwrap().remove(0);
        assert!(ann.profile_media_id.is_some(), "first photo found becomes the profile photo");
        // Second try with the same folder finds nothing new and leaves one open.
        let again = find_missing_photos(&db, &dir, &silent()).unwrap();
        assert_eq!((again.found.len(), again.remaining), (0, 1));
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn a_later_search_is_folded_into_the_import_report() {
        let mut report = ImportReport {
            photos_missing: 2,
            photos_not_found: vec![
                PhotoOutcome { person: "Ann Lee".into(), file: "Z:\\Media\\ann.jpg".into(), reason: "not found".into() },
                PhotoOutcome { person: "Bob Lee".into(), file: "Z:\\Media\\bob.jpg".into(), reason: "not found".into() },
            ],
            ..Default::default()
        };
        let search = PhotoSearchReport {
            folder: "/Volumes/Share/Pictures".into(),
            found: vec![PhotoOutcome { person: "Ann Lee".into(), file: "/Volumes/Share/Pictures/old/ANN.JPG".into(), reason: String::new() }],
            not_found: vec![],
            remaining: 1,
        };
        report.absorb_search(&search);
        assert_eq!((report.photos_added, report.photos_missing), (1, 1));
        assert_eq!(report.photos_not_found.len(), 1);
        assert_eq!(report.photos_not_found[0].person, "Bob Lee");
        assert_eq!(report.photos_found.len(), 1);
        assert!(report.photos_found[0].reason.contains("found later in /Volumes/Share/Pictures"));
    }

    #[test]
    fn parallel_walk_finds_every_file_once_and_skips_recycle() {
        let dir = std::env::temp_dir().join(format!("ftree-walk-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let mut expected = 0;
        for a in 0..6 {
            for b in 0..5 {
                let d = dir.join(format!("a{a}")).join(format!("b{b}"));
                std::fs::create_dir_all(&d).unwrap();
                for f in 0..4 {
                    std::fs::write(d.join(format!("f{f}.jpg")), b"x").unwrap();
                    expected += 1;
                }
            }
        }
        std::fs::create_dir_all(dir.join("#recycle")).unwrap();
        std::fs::write(dir.join("#recycle").join("gone.jpg"), b"x").unwrap();
        std::fs::write(dir.join(".DS_Store"), b"x").unwrap();
        let mut seen = std::collections::HashSet::new();
        let mut folders = 0;
        let stop = AtomicBool::new(false);
        walk_parallel(&dir, 8, &stop, |_, files| {
            folders += 1;
            for (p, _) in files {
                assert!(seen.insert(p), "file reported twice");
            }
            true
        });
        assert_eq!(seen.len(), expected);
        assert_eq!(folders, 1 + 6 + 30, "root + a* + a*/b*");
        // Early stop is honoured.
        let mut calls = 0;
        let stop = AtomicBool::new(false);
        walk_parallel(&dir, 8, &stop, |_, _| { calls += 1; calls < 3 });
        assert_eq!(calls, 3);
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn progress_is_reported_and_cancel_rolls_back() {
        use std::cell::RefCell;
        let db = test_db();
        let seen: RefCell<Vec<String>> = RefCell::new(vec![]);
        let record = |p: ImportProgress| seen.borrow_mut().push(p.phase);
        let no = AtomicBool::new(false);
        let ctl = ImportControl { progress: &record, cancel: &no, skip_photos: &no };
        import_text(&db, SAMPLE, None, None, &ctl).unwrap();
        let phases = seen.borrow();
        assert!(phases.contains(&"people".to_string()) && phases.contains(&"families".to_string()) && phases.last() == Some(&"finishing".to_string()), "{phases:?}");
        drop(phases);

        // Scanning reports how many wanted names it has spotted, and the latest ones.
        let dir = std::env::temp_dir().join(format!("ftree-spot-{}", std::process::id()));
        std::fs::create_dir_all(dir.join("a")).unwrap();
        std::fs::write(dir.join("a").join("john.png"), crate::media::test_png(10, 10)).unwrap();
        let last: RefCell<Option<ImportProgress>> = RefCell::new(None);
        let keep = |p: ImportProgress| { if p.phase == "indexing" { *last.borrow_mut() = Some(p); } };
        let ctl = ImportControl { progress: &keep, cancel: &no, skip_photos: &no };
        let ged = "0 HEAD\n1 CHAR UTF-8\n0 @I1@ INDI\n1 NAME John /Smith/\n1 OBJE\n2 FILE C:\\x\\john.png\n1 OBJE\n2 FILE C:\\x\\nope.png\n0 TRLR\n";
        import_text(&test_db(), ged, None, Some(&dir), &ctl).unwrap();
        let p = last.borrow().clone().unwrap();
        assert_eq!(p.spotted, 1);
        assert_eq!(p.recent, vec!["a/john.png".to_string()]);
        assert!(p.detail.contains("spotted 1 of 2 photos"), "{}", p.detail);
        std::fs::remove_dir_all(&dir).unwrap();

        let db2 = test_db();
        let yes = AtomicBool::new(true);
        let ctl = ImportControl { progress: &record, cancel: &yes, skip_photos: &no };
        let err = import_text(&db2, SAMPLE, None, None, &ctl).err().expect("cancelled");
        assert!(err.to_string().contains("cancelled"));
        assert_eq!(people::list(&db2.conn, "").unwrap().len(), 0, "rolled back");
    }

    #[test]
    fn preview_rejects_non_gedcom() {
        let dir = std::env::temp_dir().join(format!("ftree-gedprev-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let p = dir.join("x.ged");
        std::fs::write(&p, "hello world").unwrap();
        assert!(preview(&p).is_err());
        std::fs::write(&p, SAMPLE).unwrap();
        let pv = preview(&p).unwrap();
        assert_eq!((pv.people, pv.families), (4, 1));
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
