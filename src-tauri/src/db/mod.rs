pub mod events;
pub mod families;
pub mod links;
pub mod media;
pub mod missing_photos;
pub mod people;
pub mod research;
pub mod schema;
pub mod sources;

use std::path::{Path, PathBuf};

use rusqlite::{params, Connection, OpenFlags};

use crate::error::{AppError, AppResult};

pub struct Database {
    pub conn: Connection,
    pub path: PathBuf,
}

pub fn now() -> String {
    chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Secs, true)
}

fn configure(conn: &Connection) -> AppResult<()> {
    // Rollback journal (not WAL) so the tree stays a single file that can be copied.
    conn.execute_batch(
        "PRAGMA journal_mode = DELETE;
         PRAGMA synchronous = FULL;
         PRAGMA foreign_keys = ON;",
    )?;
    Ok(())
}

impl Database {
    /// Create a brand new tree file. Fails if the file already exists.
    pub fn create(path: &Path) -> AppResult<Self> {
        if path.exists() {
            return Err(AppError::Invalid(format!("A file already exists at {}", path.display())));
        }
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent)?;
        }
        let conn = Connection::open(path)?;
        configure(&conn)?;
        conn.pragma_update(None, "application_id", schema::APPLICATION_ID)?;
        let mut db = Database { conn, path: path.to_path_buf() };
        db.migrate()?;
        Ok(db)
    }

    /// Open an existing tree, taking a backup first if its schema needs upgrading.
    pub fn open(path: &Path) -> AppResult<Self> {
        if !path.exists() {
            return Err(AppError::NotFound(format!("Could not find {}", path.display())));
        }
        {
            let probe = Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_ONLY)?;
            let app_id: i32 = probe.pragma_query_value(None, "application_id", |r| r.get(0))?;
            if app_id != schema::APPLICATION_ID {
                return Err(AppError::Invalid("This file is not a Family Tree file.".into()));
            }
            let version: i32 = probe.pragma_query_value(None, "user_version", |r| r.get(0))?;
            if version > schema::CURRENT_VERSION {
                return Err(AppError::Invalid(
                    "This tree was saved by a newer version of Family Tree. Please update the app.".into(),
                ));
            }
            if version < schema::CURRENT_VERSION {
                drop(probe);
                crate::backup::backup_file(path, "before-upgrade")?;
            }
        }
        let conn = Connection::open(path)?;
        configure(&conn)?;
        let mut db = Database { conn, path: path.to_path_buf() };
        db.migrate()?;
        Ok(db)
    }

    fn migrate(&mut self) -> AppResult<()> {
        let mut version: i32 = self.conn.pragma_query_value(None, "user_version", |r| r.get(0))?;
        let started_at = version;
        while (version as usize) < schema::MIGRATIONS.len() {
            let tx = self.conn.transaction()?;
            tx.execute_batch(schema::MIGRATIONS[version as usize])?;
            version += 1;
            tx.pragma_update(None, "user_version", version)?;
            tx.execute(
                "INSERT INTO schema_meta (version, app_version, migrated_at) VALUES (?1, ?2, ?3)",
                params![version, env!("CARGO_PKG_VERSION"), now()],
            )?;
            tx.commit()?;
        }
        if started_at < 4 && version >= 4 {
            // Trees imported before v4 only have the report text; recover the missing list from it.
            let _ = missing_photos::backfill_from_report(&self.conn);
        }
        Ok(())
    }

    pub fn name(&self) -> String {
        self.path.file_stem().map(|s| s.to_string_lossy().to_string()).unwrap_or_else(|| "Family Tree".into())
    }

    pub fn people_count(&self) -> AppResult<i64> {
        Ok(self.conn.query_row("SELECT COUNT(*) FROM person WHERE deleted_at IS NULL", [], |r| r.get(0))?)
    }

    pub fn get_setting(&self, key: &str) -> AppResult<Option<String>> {
        use rusqlite::OptionalExtension;
        Ok(self.conn.query_row("SELECT value FROM setting WHERE key = ?1", [key], |r| r.get(0)).optional()?)
    }

    pub fn set_setting(&self, key: &str, value: &str) -> AppResult<()> {
        self.conn.execute(
            "INSERT INTO setting (key, value) VALUES (?1, ?2) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            params![key, value],
        )?;
        Ok(())
    }
}

#[cfg(test)]
pub fn test_db() -> Database {
    let conn = Connection::open_in_memory().unwrap();
    configure(&conn).unwrap();
    let mut db = Database { conn, path: PathBuf::from(":memory:") };
    db.migrate().unwrap();
    db
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn migrates_fresh_db_to_current_version() {
        let db = test_db();
        let v: i32 = db.conn.pragma_query_value(None, "user_version", |r| r.get(0)).unwrap();
        assert_eq!(v, schema::CURRENT_VERSION);
        let rows: i64 = db.conn.query_row("SELECT COUNT(*) FROM schema_meta", [], |r| r.get(0)).unwrap();
        assert_eq!(rows, schema::CURRENT_VERSION as i64);
    }

    #[test]
    fn create_and_reopen_file() {
        let dir = std::env::temp_dir().join(format!("ftree-test-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("test.ftree");
        let _ = std::fs::remove_file(&path);
        {
            let db = Database::create(&path).unwrap();
            db.set_setting("hello", "world").unwrap();
        }
        let db = Database::open(&path).unwrap();
        assert_eq!(db.get_setting("hello").unwrap().as_deref(), Some("world"));
        assert!(Database::create(&path).is_err(), "must not overwrite an existing file");
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn rejects_foreign_sqlite_files() {
        let dir = std::env::temp_dir().join(format!("ftree-test-foreign-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("other.db");
        let _ = std::fs::remove_file(&path);
        Connection::open(&path).unwrap().execute_batch("CREATE TABLE t(x)").unwrap();
        assert!(Database::open(&path).is_err());
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
