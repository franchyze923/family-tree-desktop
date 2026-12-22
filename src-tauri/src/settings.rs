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
}

impl Default for AppSettings {
    fn default() -> Self {
        AppSettings { recent_files: vec![], last_opened: None, text_zoom: 1.0 }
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

/// `~/Documents/Family Tree`, created on demand.
pub fn default_tree_dir(app: &AppHandle) -> AppResult<PathBuf> {
    let docs = app.path().document_dir().or_else(|_| app.path().home_dir()).map_err(|e| AppError::Other(e.to_string()))?;
    let dir = docs.join("Family Tree");
    std::fs::create_dir_all(&dir)?;
    Ok(dir)
}
