//! App-level settings (not tree data): recent files and text zoom.
//! Stored as JSON in the OS config dir.

use std::path::PathBuf;

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager};

use crate::error::{AppError, AppResult};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default)]
pub struct AppSettings {
    pub recent_files: Vec<String>,
    pub last_opened: Option<String>,
    pub text_zoom: f64,
    /// Ask GitHub for the newest release when the program starts.
    pub check_updates: bool,
    /// A version the user chose not to be reminded about, such as "0.2.0".
    pub skip_version: String,
}

impl Default for AppSettings {
    fn default() -> Self {
        AppSettings { recent_files: vec![], last_opened: None, text_zoom: 1.0, check_updates: true, skip_version: String::new() }
    }
}

fn path(app: &AppHandle) -> AppResult<PathBuf> {
    let dir = app.path().app_config_dir().map_err(|e| AppError::Other(e.to_string()))?;
    std::fs::create_dir_all(&dir)?;
    Ok(dir.join("settings.json"))
}

pub fn load(app: &AppHandle) -> AppSettings {
    path(app)
        .ok()
        .and_then(|p| std::fs::read_to_string(p).ok())
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default()
}

pub fn save(app: &AppHandle, settings: &AppSettings) -> AppResult<()> {
    let p = path(app)?;
    let json = serde_json::to_string_pretty(settings).map_err(|e| AppError::Other(e.to_string()))?;
    std::fs::write(p, json)?;
    Ok(())
}

pub fn remember_file(app: &AppHandle, file: &str) -> AppResult<AppSettings> {
    let mut s = load(app);
    s.recent_files.retain(|f| f != file);
    s.recent_files.insert(0, file.to_string());
    s.recent_files.truncate(8);
    s.last_opened = Some(file.to_string());
    save(app, &s)?;
    Ok(s)
}

pub fn forget_file(app: &AppHandle, file: &str) -> AppResult<AppSettings> {
    let mut s = load(app);
    s.recent_files.retain(|f| f != file);
    if s.last_opened.as_deref() == Some(file) {
        s.last_opened = None;
    }
    save(app, &s)?;
    Ok(s)
}

/// What the welcome screen shows for one recently opened tree.
#[derive(Debug, Clone, Serialize)]
pub struct RecentTree {
    pub path: String,
    pub name: String,
    /// None when the file is missing or could not be read.
    pub people_count: Option<i64>,
    /// Last modification time as Unix seconds, when the file exists.
    pub modified_secs: Option<i64>,
    pub exists: bool,
}

/// Peeks at each recent file without opening it in the app. A read-only connection
/// is used for the count so nothing is written to a file the user has not opened.
pub fn recent_trees(app: &AppHandle) -> Vec<RecentTree> {
    load(app)
        .recent_files
        .iter()
        .map(|file| {
            let path = PathBuf::from(file);
            let name = path.file_stem().map(|s| s.to_string_lossy().to_string()).unwrap_or_else(|| file.clone());
            let meta = std::fs::metadata(&path).ok();
            let exists = meta.as_ref().map(|m| m.is_file()).unwrap_or(false);
            let modified_secs = meta
                .and_then(|m| m.modified().ok())
                .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                .map(|d| d.as_secs() as i64);
            let people_count = if exists { peek_people_count(&path) } else { None };
            RecentTree { path: file.clone(), name, people_count, modified_secs, exists }
        })
        .collect()
}

fn peek_people_count(path: &PathBuf) -> Option<i64> {
    use rusqlite::{Connection, OpenFlags};
    let conn = Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX).ok()?;
    conn.busy_timeout(std::time::Duration::from_millis(300)).ok()?;
    conn.query_row("SELECT COUNT(*) FROM person WHERE deleted_at IS NULL", [], |r| r.get(0)).ok()
}

/// `~/Documents/Family Tree`, created on demand.
pub fn default_tree_dir(app: &AppHandle) -> AppResult<PathBuf> {
    let docs = app.path().document_dir().or_else(|_| app.path().home_dir()).map_err(|e| AppError::Other(e.to_string()))?;
    let dir = docs.join("Family Tree");
    std::fs::create_dir_all(&dir)?;
    Ok(dir)
}
