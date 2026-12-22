//! Photos an import referenced but could not find. Kept so the user can point the
//! app at another folder later and try again, as many times as they like.

use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};

use crate::error::AppResult;

use super::now;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MissingPhoto {
    pub id: i64,
    pub person_id: i64,
    pub person_name: String,
    pub file: String,
    pub is_primary: bool,
}

pub fn add(conn: &Connection, person_id: i64, file: &str, is_primary: bool, reason: &str) -> AppResult<()> {
    conn.execute(
        "INSERT INTO missing_photo (person_id, file, is_primary, reason, created_at) VALUES (?1, ?2, ?3, ?4, ?5)",
        params![person_id, file, is_primary, reason, now()],
    )?;
    Ok(())
}

pub fn open_count(conn: &Connection) -> AppResult<i64> {
    Ok(conn.query_row(
        "SELECT COUNT(*) FROM missing_photo m JOIN person p ON p.id = m.person_id WHERE m.resolved_at IS NULL AND p.deleted_at IS NULL",
        [],
        |r| r.get(0),
    )?)
}

pub fn list_open(conn: &Connection) -> AppResult<Vec<MissingPhoto>> {
    let mut stmt = conn.prepare(
        "SELECT m.id, m.person_id, TRIM(p.given_names || ' ' || p.surname), m.file, m.is_primary
         FROM missing_photo m JOIN person p ON p.id = m.person_id
         WHERE m.resolved_at IS NULL AND p.deleted_at IS NULL
         ORDER BY p.surname, p.given_names, m.id",
    )?;
    let rows = stmt.query_map([], |r| {
        Ok(MissingPhoto { id: r.get(0)?, person_id: r.get(1)?, person_name: r.get(2)?, file: r.get(3)?, is_primary: r.get(4)? })
    })?;
    Ok(rows.collect::<Result<_, _>>()?)
}

pub fn list_for_person(conn: &Connection, person_id: i64) -> AppResult<Vec<MissingPhoto>> {
    let mut stmt = conn.prepare(
        "SELECT m.id, m.person_id, TRIM(p.given_names || ' ' || p.surname), m.file, m.is_primary
         FROM missing_photo m JOIN person p ON p.id = m.person_id
         WHERE m.resolved_at IS NULL AND m.person_id = ?1 ORDER BY m.id",
    )?;
    let rows = stmt.query_map([person_id], |r| {
        Ok(MissingPhoto { id: r.get(0)?, person_id: r.get(1)?, person_name: r.get(2)?, file: r.get(3)?, is_primary: r.get(4)? })
    })?;
    Ok(rows.collect::<Result<_, _>>()?)
}

pub fn get(conn: &Connection, id: i64) -> AppResult<MissingPhoto> {
    use rusqlite::OptionalExtension;
    conn.query_row(
        "SELECT m.id, m.person_id, TRIM(p.given_names || ' ' || p.surname), m.file, m.is_primary
         FROM missing_photo m JOIN person p ON p.id = m.person_id WHERE m.id = ?1",
        [id],
        |r| Ok(MissingPhoto { id: r.get(0)?, person_id: r.get(1)?, person_name: r.get(2)?, file: r.get(3)?, is_primary: r.get(4)? }),
    )
    .optional()?
    .ok_or_else(|| crate::error::AppError::NotFound("That missing-photo entry is gone.".into()))
}

pub fn resolve(conn: &Connection, id: i64) -> AppResult<()> {
    conn.execute("UPDATE missing_photo SET resolved_at=?1 WHERE id=?2", params![now(), id])?;
    Ok(())
}

/// Give up on a missing photo so it stops being counted.
pub fn dismiss(conn: &Connection, id: i64) -> AppResult<()> {
    resolve(conn, id)
}

/// One-time recovery for trees imported before this table existed: read the stored
/// import report and re-create entries for people whose name matches exactly one person.
pub fn backfill_from_report(conn: &Connection) -> AppResult<usize> {
    use rusqlite::OptionalExtension;
    let json: Option<String> = conn.query_row("SELECT value FROM setting WHERE key='last_import_report'", [], |r| r.get(0)).optional()?;
    let Some(json) = json else { return Ok(0) };
    let report: serde_json::Value = match serde_json::from_str(&json) { Ok(v) => v, Err(_) => return Ok(0) };
    let Some(items) = report.get("photos_not_found").and_then(|v| v.as_array()) else { return Ok(0) };
    let mut added = 0;
    for item in items {
        let (Some(person), Some(file)) = (item.get("person").and_then(|v| v.as_str()), item.get("file").and_then(|v| v.as_str())) else { continue };
        let reason = item.get("reason").and_then(|v| v.as_str()).unwrap_or("");
        if reason.starts_with("skipped") || reason == "not found" || reason.is_empty() {
            let ids: Vec<i64> = {
                let mut stmt = conn.prepare("SELECT id FROM person WHERE TRIM(given_names || ' ' || surname) = ?1 AND deleted_at IS NULL")?;
                let rows = stmt.query_map([person], |r| r.get(0))?;
                rows.collect::<Result<_, _>>()?
            };
            if ids.len() == 1 {
                add(conn, ids[0], file, false, reason)?;
                added += 1;
            }
        }
    }
    Ok(added)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::{people, test_db};
    use crate::models::PersonInput;

    #[test]
    fn add_list_resolve() {
        let db = test_db();
        let id = people::create(&db.conn, &PersonInput { given_names: "Ann".into(), surname: "Lee".into(), ..Default::default() }).unwrap();
        add(&db.conn, id, "Z:\\Media\\ann.jpg", true, "not found").unwrap();
        add(&db.conn, id, "Z:\\Media\\ann2.jpg", false, "not found").unwrap();
        assert_eq!(open_count(&db.conn).unwrap(), 2);
        let open = list_open(&db.conn).unwrap();
        assert_eq!(open[0].person_name, "Ann Lee");
        resolve(&db.conn, open[0].id).unwrap();
        assert_eq!(open_count(&db.conn).unwrap(), 1);
    }

    #[test]
    fn backfill_matches_unique_names_only() {
        let db = test_db();
        let a = people::create(&db.conn, &PersonInput { given_names: "Ann".into(), surname: "Lee".into(), ..Default::default() }).unwrap();
        people::create(&db.conn, &PersonInput { given_names: "Bob".into(), surname: "Lee".into(), ..Default::default() }).unwrap();
        people::create(&db.conn, &PersonInput { given_names: "Bob".into(), surname: "Lee".into(), ..Default::default() }).unwrap();
        db.set_setting("last_import_report", r#"{"photos_not_found":[{"person":"Ann Lee","file":"a.jpg","reason":"not found"},{"person":"Bob Lee","file":"b.jpg","reason":"not found"},{"person":"Ann Lee","file":"c.heic","reason":"could not be read: x"}]}"#).unwrap();
        assert_eq!(backfill_from_report(&db.conn).unwrap(), 1);
        let open = list_open(&db.conn).unwrap();
        assert_eq!(open.len(), 1);
        assert_eq!((open[0].person_id, open[0].file.as_str()), (a, "a.jpg"));
    }
}
