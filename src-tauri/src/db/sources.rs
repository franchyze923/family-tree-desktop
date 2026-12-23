//! Sources (where a fact came from) and citations (a fact's pointer into a source).
//! A source is a book, a census, a certificate, a website. A citation says "this fact
//! is supported by that source, on this page, and here is what it said".

use rusqlite::{params, Connection, OptionalExtension, Row};
use serde::{Deserialize, Serialize};

use crate::error::{AppError, AppResult};

use super::now;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Source {
    pub id: i64,
    pub title: String,
    pub author: String,
    pub publication: String,
    pub repository: String,
    pub notes: String,
    pub citation_count: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct SourceInput {
    pub title: String,
    #[serde(default)]
    pub author: String,
    #[serde(default)]
    pub publication: String,
    #[serde(default)]
    pub repository: String,
    #[serde(default)]
    pub notes: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Citation {
    pub id: i64,
    pub source_id: i64,
    pub source_title: String,
    pub owner_type: String,
    pub owner_id: i64,
    /// Where in the source: page, entry, image number, URL.
    pub page: String,
    /// GEDCOM QUAY: 0 unreliable, 1 questionable, 2 secondary, 3 primary. None = not said.
    pub quality: Option<i64>,
    /// What the source actually says, copied out.
    pub quote: String,
    /// Date of the record itself, as typed.
    pub date_text: String,
    pub notes: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct CitationInput {
    pub source_id: i64,
    #[serde(default)]
    pub page: String,
    #[serde(default)]
    pub quality: Option<i64>,
    #[serde(default)]
    pub quote: String,
    #[serde(default)]
    pub date_text: String,
    #[serde(default)]
    pub notes: String,
}

/// One place a source is cited, for the Sources screen.
#[derive(Debug, Clone, Serialize)]
pub struct SourceUse {
    pub citation_id: i64,
    pub person_id: Option<i64>,
    pub person_name: String,
    pub what: String,
    pub page: String,
}

fn source_from_row(r: &Row) -> rusqlite::Result<Source> {
    Ok(Source {
        id: r.get("id")?,
        title: r.get("title")?,
        author: r.get("author")?,
        publication: r.get("publication")?,
        repository: r.get("repository")?,
        notes: r.get("notes")?,
        citation_count: r.get("citation_count")?,
    })
}

fn citation_from_row(r: &Row) -> rusqlite::Result<Citation> {
    Ok(Citation {
        id: r.get("id")?,
        source_id: r.get("source_id")?,
        source_title: r.get("source_title")?,
        owner_type: r.get("owner_type")?,
        owner_id: r.get("owner_id")?,
        page: r.get("page")?,
        quality: r.get("quality")?,
        quote: r.get("quote")?,
        date_text: r.get("date_text")?,
        notes: r.get("notes")?,
    })
}

const SOURCE_SQL: &str = "SELECT s.*, (SELECT COUNT(*) FROM citation c WHERE c.source_id = s.id) AS citation_count FROM source s";
const CITATION_SQL: &str = "SELECT c.*, s.title AS source_title FROM citation c JOIN source s ON s.id = c.source_id";

fn validate(input: &SourceInput) -> AppResult<()> {
    if input.title.trim().is_empty() {
        return Err(AppError::Invalid("Please give the source a title.".into()));
    }
    Ok(())
}

pub fn list(conn: &Connection, query: &str) -> AppResult<Vec<Source>> {
    let like = format!("%{}%", query.trim());
    let mut stmt = conn.prepare(&format!(
        "{SOURCE_SQL} WHERE (?1 = '%%' OR s.title LIKE ?1 OR s.author LIKE ?1 OR s.publication LIKE ?1 OR s.repository LIKE ?1)
         ORDER BY s.title COLLATE NOCASE, s.id"
    ))?;
    Ok(stmt.query_map([like], source_from_row)?.collect::<Result<Vec<_>, _>>()?)
}

pub fn get(conn: &Connection, id: i64) -> AppResult<Source> {
    conn.query_row(&format!("{SOURCE_SQL} WHERE s.id = ?1"), [id], source_from_row)
        .optional()?
        .ok_or_else(|| AppError::NotFound("That source no longer exists.".into()))
}

pub fn create(conn: &Connection, input: &SourceInput) -> AppResult<i64> {
    validate(input)?;
    conn.execute(
        "INSERT INTO source (title, author, publication, repository, notes, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?6)",
        params![input.title.trim(), input.author.trim(), input.publication.trim(), input.repository.trim(), input.notes.trim(), now()],
    )?;
    Ok(conn.last_insert_rowid())
}

pub fn update(conn: &Connection, id: i64, input: &SourceInput) -> AppResult<()> {
    validate(input)?;
    let n = conn.execute(
        "UPDATE source SET title=?2, author=?3, publication=?4, repository=?5, notes=?6, updated_at=?7 WHERE id=?1",
        params![id, input.title.trim(), input.author.trim(), input.publication.trim(), input.repository.trim(), input.notes.trim(), now()],
    )?;
    if n == 0 {
        return Err(AppError::NotFound("That source no longer exists.".into()));
    }
    Ok(())
}

/// Removes the source and every citation of it. Returns how many citations went with it.
pub fn delete(conn: &Connection, id: i64) -> AppResult<i64> {
    let cited: i64 = conn.query_row("SELECT COUNT(*) FROM citation WHERE source_id=?1", [id], |r| r.get(0))?;
    conn.execute("DELETE FROM citation WHERE source_id=?1", [id])?;
    let n = conn.execute("DELETE FROM source WHERE id=?1", [id])?;
    if n == 0 {
        return Err(AppError::NotFound("That source no longer exists.".into()));
    }
    Ok(cited)
}

/// An existing source with exactly this title (case-insensitive), so imports reuse it.
pub fn find_by_title(conn: &Connection, title: &str) -> AppResult<Option<i64>> {
    Ok(conn
        .query_row("SELECT id FROM source WHERE title = ?1 COLLATE NOCASE ORDER BY id LIMIT 1", [title.trim()], |r| r.get(0))
        .optional()?)
}

fn check_owner(owner_type: &str) -> AppResult<()> {
    if !matches!(owner_type, "person" | "family" | "event") {
        return Err(AppError::Invalid("Unknown citation owner.".into()));
    }
    Ok(())
}

pub fn cite(conn: &Connection, owner_type: &str, owner_id: i64, input: &CitationInput) -> AppResult<i64> {
    check_owner(owner_type)?;
    let exists: bool = conn.query_row("SELECT COUNT(*) > 0 FROM source WHERE id=?1", [input.source_id], |r| r.get(0))?;
    if !exists {
        return Err(AppError::NotFound("That source no longer exists.".into()));
    }
    conn.execute(
        "INSERT INTO citation (source_id, owner_type, owner_id, page, quality, quote, date_text, notes, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
        params![input.source_id, owner_type, owner_id, input.page.trim(), input.quality, input.quote.trim(), input.date_text.trim(), input.notes.trim(), now()],
    )?;
    Ok(conn.last_insert_rowid())
}

pub fn get_citation(conn: &Connection, id: i64) -> AppResult<Citation> {
    conn.query_row(&format!("{CITATION_SQL} WHERE c.id = ?1"), [id], citation_from_row)
        .optional()?
        .ok_or_else(|| AppError::NotFound("That citation no longer exists.".into()))
}

pub fn update_citation(conn: &Connection, id: i64, input: &CitationInput) -> AppResult<()> {
    let n = conn.execute(
        "UPDATE citation SET source_id=?2, page=?3, quality=?4, quote=?5, date_text=?6, notes=?7 WHERE id=?1",
        params![id, input.source_id, input.page.trim(), input.quality, input.quote.trim(), input.date_text.trim(), input.notes.trim()],
    )?;
    if n == 0 {
        return Err(AppError::NotFound("That citation no longer exists.".into()));
    }
    Ok(())
}

pub fn delete_citation(conn: &Connection, id: i64) -> AppResult<()> {
    conn.execute("DELETE FROM citation WHERE id=?1", [id])?;
    Ok(())
}

#[allow(dead_code)]
pub fn for_owner(conn: &Connection, owner_type: &str, owner_id: i64) -> AppResult<Vec<Citation>> {
    let mut stmt = conn.prepare(&format!("{CITATION_SQL} WHERE c.owner_type=?1 AND c.owner_id=?2 ORDER BY c.id"))?;
    Ok(stmt.query_map(params![owner_type, owner_id], citation_from_row)?.collect::<Result<Vec<_>, _>>()?)
}

/// Every citation that belongs on this person's page: the person, their facts, their
/// families and the families' facts (marriages).
pub fn for_person(conn: &Connection, person_id: i64) -> AppResult<Vec<Citation>> {
    let mut stmt = conn.prepare(&format!(
        "{CITATION_SQL} WHERE
           (c.owner_type = 'person' AND c.owner_id = ?1)
        OR (c.owner_type = 'event' AND c.owner_id IN (SELECT id FROM event WHERE owner_type = 'person' AND owner_id = ?1))
        OR (c.owner_type = 'family' AND c.owner_id IN (SELECT id FROM family WHERE (partner1_id = ?1 OR partner2_id = ?1) AND deleted_at IS NULL))
        OR (c.owner_type = 'event' AND c.owner_id IN (
              SELECT e.id FROM event e JOIN family f ON f.id = e.owner_id AND e.owner_type = 'family'
              WHERE (f.partner1_id = ?1 OR f.partner2_id = ?1) AND f.deleted_at IS NULL))
         ORDER BY c.id"
    ))?;
    Ok(stmt.query_map([person_id], citation_from_row)?.collect::<Result<Vec<_>, _>>()?)
}

pub fn fact_label(kind: &str, label: &str) -> String {
    match kind {
        "birth" => "Birth",
        "christening" => "Christening",
        "death" => "Death",
        "burial" => "Burial",
        "occupation" => "Occupation",
        "residence" => "Residence",
        "education" => "Education",
        "military" => "Military service",
        "immigration" => "Immigration",
        "marriage" => "Marriage",
        "engagement" => "Engagement",
        "divorce" => "Divorce",
        "separation" => "Separation",
        _ => return if label.trim().is_empty() { "Fact".to_string() } else { label.trim().to_string() },
    }
    .to_string()
}

fn person_name(conn: &Connection, id: i64) -> AppResult<Option<String>> {
    Ok(conn
        .query_row("SELECT TRIM(given_names || ' ' || surname) FROM person WHERE id=?1 AND deleted_at IS NULL", [id], |r| r.get(0))
        .optional()?)
}

fn family_names(conn: &Connection, id: i64) -> AppResult<(Option<i64>, String)> {
    let (p1, p2): (Option<i64>, Option<i64>) = conn
        .query_row("SELECT partner1_id, partner2_id FROM family WHERE id=?1", [id], |r| Ok((r.get(0)?, r.get(1)?)))
        .optional()?
        .unwrap_or((None, None));
    let mut names = Vec::new();
    for p in [p1, p2].into_iter().flatten() {
        if let Some(n) = person_name(conn, p)? {
            names.push(n);
        }
    }
    Ok((p1.or(p2), if names.is_empty() { "(family)".into() } else { names.join(" & ") }))
}

/// Who and what each citation of this source supports.
pub fn uses(conn: &Connection, source_id: i64) -> AppResult<Vec<SourceUse>> {
    let mut stmt = conn.prepare("SELECT id, owner_type, owner_id, page FROM citation WHERE source_id=?1 ORDER BY id")?;
    let rows: Vec<(i64, String, i64, String)> =
        stmt.query_map([source_id], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)))?.collect::<Result<Vec<_>, _>>()?;
    let mut out = Vec::new();
    for (citation_id, owner_type, owner_id, page) in rows {
        let (person_id, person_name, what) = match owner_type.as_str() {
            "person" => match person_name(conn, owner_id)? {
                Some(n) => (Some(owner_id), n, "Person".to_string()),
                None => continue,
            },
            "family" => {
                let (pid, names) = family_names(conn, owner_id)?;
                (pid, names, "Family".to_string())
            }
            _ => {
                let ev: Option<(String, i64, String, String)> = conn
                    .query_row("SELECT owner_type, owner_id, kind, label FROM event WHERE id=?1", [owner_id], |r| {
                        Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?))
                    })
                    .optional()?;
                let Some((eo_type, eo_id, kind, label)) = ev else { continue };
                let what = fact_label(&kind, &label);
                if eo_type == "person" {
                    match person_name(conn, eo_id)? {
                        Some(n) => (Some(eo_id), n, what),
                        None => continue,
                    }
                } else {
                    let (pid, names) = family_names(conn, eo_id)?;
                    (pid, names, what)
                }
            }
        };
        out.push(SourceUse { citation_id, person_id, person_name, what, page });
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::{events, people, test_db};
    use crate::models::{EventInput, PersonInput};

    #[test]
    fn sources_and_citations_round_trip() {
        let db = test_db();
        let c = &db.conn;
        let pid = people::create(c, &PersonInput { given_names: "Ann".into(), surname: "Lee".into(), ..Default::default() }).unwrap();
        let eid = events::create(c, "person", pid, &EventInput { kind: "birth".into(), date_text: "1900".into(), ..Default::default() }).unwrap();
        let sid = create(c, &SourceInput { title: "1900 Census".into(), author: "".into(), ..Default::default() }).unwrap();
        assert!(create(c, &SourceInput { title: "  ".into(), ..Default::default() }).is_err());
        let cid = cite(c, "event", eid, &CitationInput { source_id: sid, page: "sheet 4".into(), quality: Some(3), quote: "Ann, age 0".into(), ..Default::default() }).unwrap();
        cite(c, "person", pid, &CitationInput { source_id: sid, ..Default::default() }).unwrap();

        let mine = for_person(c, pid).unwrap();
        assert_eq!(mine.len(), 2);
        assert_eq!(mine[0].source_title, "1900 Census");
        assert_eq!(list(c, "").unwrap()[0].citation_count, 2);
        assert_eq!(list(c, "census").unwrap().len(), 1);
        assert_eq!(list(c, "nothing").unwrap().len(), 0);
        assert_eq!(find_by_title(c, "1900 CENSUS").unwrap(), Some(sid));

        let u = uses(c, sid).unwrap();
        assert_eq!(u.len(), 2);
        assert_eq!(u[0].what, "Birth");
        assert_eq!(u[0].person_name, "Ann Lee");
        assert_eq!(u[1].what, "Person");

        update_citation(c, cid, &CitationInput { source_id: sid, page: "sheet 5".into(), ..Default::default() }).unwrap();
        assert_eq!(get_citation(c, cid).unwrap().page, "sheet 5");
        delete_citation(c, cid).unwrap();
        assert_eq!(for_owner(c, "event", eid).unwrap().len(), 0);
        assert_eq!(delete(c, sid).unwrap(), 1);
        assert!(get(c, sid).is_err());
    }
}
