//! Dated copies of a tree file in a `Backups` folder next to it.

use std::path::{Path, PathBuf};

use crate::db::Database;
use crate::error::AppResult;

pub const KEEP: usize = 10;

fn backups_dir(tree: &Path) -> PathBuf {
    tree.parent().map(|p| p.to_path_buf()).unwrap_or_default().join("Backups")
}

fn backup_name(tree: &Path, tag: &str) -> String {
    let stem = tree.file_stem().map(|s| s.to_string_lossy().to_string()).unwrap_or_else(|| "tree".into());
    let stamp = chrono::Local::now().format("%Y-%m-%d %H%M%S");
    if tag.is_empty() { format!("{stem} {stamp}.ftree") } else { format!("{stem} {stamp} {tag}.ftree") }
}

/// Copy a closed tree file. Used before schema upgrades.
pub fn backup_file(tree: &Path, tag: &str) -> AppResult<PathBuf> {
    let dir = backups_dir(tree);
    std::fs::create_dir_all(&dir)?;
    let dest = dir.join(backup_name(tree, tag));
    std::fs::copy(tree, &dest)?;
    prune(tree)?;
    Ok(dest)
}

/// Consistent copy of an open tree using SQLite's online backup.
pub fn backup_open(db: &Database) -> AppResult<PathBuf> {
    let dir = backups_dir(&db.path);
    std::fs::create_dir_all(&dir)?;
    let dest = dir.join(backup_name(&db.path, ""));
    db.conn.backup::<_, _, fn(rusqlite::backup::Progress)>(rusqlite::MAIN_DB, &dest, None)?;
    prune(&db.path)?;
    Ok(dest)
}

/// Keep only the newest `KEEP` backups for this tree.
fn prune(tree: &Path) -> AppResult<()> {
    let stem = tree.file_stem().map(|s| s.to_string_lossy().to_string()).unwrap_or_default();
    let prefix = format!("{stem} ");
    let mut files: Vec<(std::time::SystemTime, PathBuf)> = std::fs::read_dir(backups_dir(tree))?
        .filter_map(|e| e.ok())
        .filter(|e| {
            let name = e.file_name().to_string_lossy().to_string();
            name.starts_with(&prefix) && name.ends_with(".ftree")
        })
        .filter_map(|e| e.metadata().ok().and_then(|m| m.modified().ok()).map(|t| (t, e.path())))
        .collect();
    files.sort_by(|a, b| b.0.cmp(&a.0));
    for (_, path) in files.into_iter().skip(KEEP) {
        let _ = std::fs::remove_file(path);
    }
    Ok(())
}

pub fn list(tree: &Path) -> AppResult<Vec<String>> {
    let dir = backups_dir(tree);
    if !dir.exists() {
        return Ok(vec![]);
    }
    let mut names: Vec<String> = std::fs::read_dir(dir)?
        .filter_map(|e| e.ok())
        .map(|e| e.file_name().to_string_lossy().to_string())
        .filter(|n| n.ends_with(".ftree"))
        .collect();
    names.sort_by(|a, b| b.cmp(a));
    Ok(names)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn backup_of_open_db_is_a_valid_tree() {
        let dir = std::env::temp_dir().join(format!("ftree-backup-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("fam.ftree");
        let _ = std::fs::remove_file(&path);
        let db = Database::create(&path).unwrap();
        db.set_setting("k", "v").unwrap();
        let dest = backup_open(&db).unwrap();
        assert!(dest.starts_with(dir.join("Backups")));
        let copy = Database::open(&dest).unwrap();
        assert_eq!(copy.get_setting("k").unwrap().as_deref(), Some("v"));
        assert_eq!(list(&path).unwrap().len(), 1);
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
