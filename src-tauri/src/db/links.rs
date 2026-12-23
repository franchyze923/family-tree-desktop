//! Web links on a person: a Find a Grave memorial, a FamilySearch profile, any page.

use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};

use crate::error::{AppError, AppResult};

use super::now;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Link {
    pub id: i64,
    pub person_id: i64,
    /// "findagrave", "familysearch" or "web", worked out from the address.
    pub kind: String,
    pub label: String,
    pub url: String,
}

pub fn kind_of(url: &str) -> &'static str {
    let u = url.to_ascii_lowercase();
    if u.contains("findagrave.com") {
        "findagrave"
    } else if u.contains("familysearch.org") {
        "familysearch"
    } else {
        "web"
    }
}

fn normalise(url: &str) -> AppResult<String> {
    let u = url.trim();
    if u.is_empty() {
        return Err(AppError::Invalid("Please paste the web address.".into()));
    }
    let with_scheme = if u.contains("://") { u.to_string() } else { format!("https://{u}") };
    if !with_scheme.starts_with("http://") && !with_scheme.starts_with("https://") {
        return Err(AppError::Invalid("Only web addresses (http or https) can be linked.".into()));
    }
    if with_scheme.len() < 12 || !with_scheme[8..].contains('.') {
        return Err(AppError::Invalid("That does not look like a web address.".into()));
    }
    Ok(with_scheme)
}

pub fn list_for(conn: &Connection, person_id: i64) -> AppResult<Vec<Link>> {
    let mut stmt = conn.prepare("SELECT id, person_id, kind, label, url FROM person_link WHERE person_id = ?1 ORDER BY id")?;
    Ok(stmt
        .query_map([person_id], |r| Ok(Link { id: r.get(0)?, person_id: r.get(1)?, kind: r.get(2)?, label: r.get(3)?, url: r.get(4)? }))?
        .collect::<Result<_, _>>()?)
}

/// Adds a link unless the person already has that exact address. Returns the link id.
pub fn add(conn: &Connection, person_id: i64, url: &str, label: &str) -> AppResult<i64> {
    let url = normalise(url)?;
    let existing: Option<i64> = conn
        .query_row("SELECT id FROM person_link WHERE person_id = ?1 AND url = ?2", params![person_id, url], |r| r.get(0))
        .ok();
    if let Some(id) = existing {
        return Ok(id);
    }
    conn.execute(
        "INSERT INTO person_link (person_id, kind, label, url, created_at) VALUES (?1, ?2, ?3, ?4, ?5)",
        params![person_id, kind_of(&url), label.trim(), url, now()],
    )?;
    Ok(conn.last_insert_rowid())
}

pub fn delete(conn: &Connection, id: i64) -> AppResult<i64> {
    let person_id: i64 = conn
        .query_row("SELECT person_id FROM person_link WHERE id = ?1", [id], |r| r.get(0))
        .map_err(|_| AppError::NotFound("That link is already gone.".into()))?;
    conn.execute("DELETE FROM person_link WHERE id = ?1", [id])?;
    Ok(person_id)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::{people, test_db};
    use crate::models::PersonInput;

    #[test]
    fn links_are_typed_normalised_and_deduplicated() {
        let db = test_db();
        let pid = people::create(&db.conn, &PersonInput { given_names: "Ann".into(), surname: "Lee".into(), ..Default::default() }).unwrap();
        let a = add(&db.conn, pid, "www.findagrave.com/memorial/123", "").unwrap();
        let b = add(&db.conn, pid, "https://www.findagrave.com/memorial/123", "").unwrap();
        assert_eq!(a, b, "same address is stored once");
        add(&db.conn, pid, "https://www.familysearch.org/tree/person/details/ABCD-123", "FamilySearch").unwrap();
        assert!(add(&db.conn, pid, "", "").is_err());
        assert!(add(&db.conn, pid, "ftp://x.y/z", "").is_err());
        let l = list_for(&db.conn, pid).unwrap();
        assert_eq!(l.len(), 2);
        assert_eq!((l[0].kind.as_str(), l[0].url.as_str()), ("findagrave", "https://www.findagrave.com/memorial/123"));
        assert_eq!(l[1].kind, "familysearch");
        assert_eq!(delete(&db.conn, a).unwrap(), pid);
        assert_eq!(list_for(&db.conn, pid).unwrap().len(), 1);
    }
}
