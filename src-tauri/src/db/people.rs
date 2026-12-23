use rusqlite::{params, Connection, OptionalExtension, Row};

use crate::error::{AppError, AppResult};
use crate::models::{Person, PersonInput, PersonSummary};

use super::now;

const SUMMARY_SQL: &str = r#"
    SELECT p.id, p.given_names, p.surname, p.sex, p.is_living, p.profile_media_id,
           (SELECT e.date_text FROM event e WHERE e.owner_type='person' AND e.owner_id=p.id AND e.kind='birth' ORDER BY e.sort_order, e.id LIMIT 1),
           (SELECT e.date_sort FROM event e WHERE e.owner_type='person' AND e.owner_id=p.id AND e.kind='birth' ORDER BY e.sort_order, e.id LIMIT 1),
           (SELECT e.date_text FROM event e WHERE e.owner_type='person' AND e.owner_id=p.id AND e.kind='death' ORDER BY e.sort_order, e.id LIMIT 1),
           (SELECT e.date_sort FROM event e WHERE e.owner_type='person' AND e.owner_id=p.id AND e.kind='death' ORDER BY e.sort_order, e.id LIMIT 1)
    FROM person p
"#;

fn summary_from_row(r: &Row) -> rusqlite::Result<PersonSummary> {
    let birth_text: Option<String> = r.get(6)?;
    let death_text: Option<String> = r.get(8)?;
    Ok(PersonSummary {
        id: r.get(0)?,
        given_names: r.get(1)?,
        surname: r.get(2)?,
        sex: r.get(3)?,
        is_living: r.get::<_, i64>(4)? != 0,
        profile_media_id: r.get(5)?,
        birth_display: birth_text.map(|t| crate::dates::parse_date(&t).display).unwrap_or_default(),
        birth_sort: r.get(7)?,
        death_display: death_text.map(|t| crate::dates::parse_date(&t).display).unwrap_or_default(),
        death_sort: r.get(9)?,
    })
}

fn person_from_row(r: &Row) -> rusqlite::Result<Person> {
    Ok(Person {
        id: r.get("id")?,
        title: r.get("title")?,
        given_names: r.get("given_names")?,
        surname: r.get("surname")?,
        maiden_name: r.get("maiden_name")?,
        nickname: r.get("nickname")?,
        sex: r.get("sex")?,
        is_living: r.get::<_, i64>("is_living")? != 0,
        profile_media_id: r.get("profile_media_id")?,
        notes: r.get("notes")?,
        research_notes: r.get("research_notes")?,
        created_at: r.get("created_at")?,
        updated_at: r.get("updated_at")?,
    })
}

fn validate(input: &PersonInput) -> AppResult<()> {
    if input.given_names.trim().is_empty() && input.surname.trim().is_empty() {
        return Err(AppError::Invalid("Please enter at least a first name or a surname.".into()));
    }
    if !["male", "female", "unknown"].contains(&input.sex.as_str()) {
        return Err(AppError::Invalid("Sex must be male, female or unknown.".into()));
    }
    Ok(())
}

/// Lists people whose names contain every word of the query, in any order and any field:
/// "helen pellano" finds Helen Marie Pellano, Helen Smith born Pellano, and "Nellie" Helen Pellano.
pub fn list(conn: &Connection, query: &str) -> AppResult<Vec<PersonSummary>> {
    let words: Vec<String> = query.split_whitespace().map(|w| format!("%{}%", w.replace(['%', '_'], ""))).filter(|w| w.len() > 2).collect();
    let haystack = "(p.title || ' ' || p.given_names || ' ' || p.surname || ' ' || p.maiden_name || ' ' || p.nickname)";
    let conds: Vec<String> = (1..=words.len()).map(|i| format!("AND {haystack} LIKE ?{i}")).collect();
    let sql = format!(
        "{SUMMARY_SQL} WHERE p.deleted_at IS NULL {} ORDER BY p.surname COLLATE NOCASE, p.given_names COLLATE NOCASE, p.id",
        conds.join(" ")
    );
    let mut stmt = conn.prepare(&sql)?;
    let rows = stmt.query_map(rusqlite::params_from_iter(words.iter()), summary_from_row)?.collect::<Result<Vec<_>, _>>()?;
    Ok(rows)
}

pub fn summary(conn: &Connection, id: i64) -> AppResult<Option<PersonSummary>> {
    let sql = format!("{SUMMARY_SQL} WHERE p.id = ?1 AND p.deleted_at IS NULL");
    Ok(conn.query_row(&sql, [id], summary_from_row).optional()?)
}

pub fn get(conn: &Connection, id: i64) -> AppResult<Person> {
    conn.query_row("SELECT * FROM person WHERE id = ?1 AND deleted_at IS NULL", [id], person_from_row)
        .optional()?
        .ok_or_else(|| AppError::NotFound("That person is no longer in the tree.".into()))
}

pub fn create(conn: &Connection, input: &PersonInput) -> AppResult<i64> {
    validate(input)?;
    let ts = now();
    conn.execute(
        "INSERT INTO person (given_names, surname, maiden_name, nickname, sex, is_living, notes, created_at, updated_at, title)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?8, ?9)",
        params![
            input.given_names.trim(),
            input.surname.trim(),
            input.maiden_name.trim(),
            input.nickname.trim(),
            input.sex,
            input.is_living as i64,
            input.notes,
            ts,
            input.title.trim()
        ],
    )?;
    Ok(conn.last_insert_rowid())
}

pub fn update(conn: &Connection, id: i64, input: &PersonInput) -> AppResult<()> {
    validate(input)?;
    let changed = conn.execute(
        "UPDATE person SET given_names=?1, surname=?2, maiden_name=?3, nickname=?4, sex=?5, is_living=?6, notes=?7, updated_at=?8, title=?10
         WHERE id = ?9 AND deleted_at IS NULL",
        params![
            input.given_names.trim(),
            input.surname.trim(),
            input.maiden_name.trim(),
            input.nickname.trim(),
            input.sex,
            input.is_living as i64,
            input.notes,
            now(),
            id,
            input.title.trim()
        ],
    )?;
    if changed == 0 {
        return Err(AppError::NotFound("That person is no longer in the tree.".into()));
    }
    Ok(())
}

pub fn update_research_notes(conn: &Connection, id: i64, notes: &str) -> AppResult<()> {
    conn.execute("UPDATE person SET research_notes=?1, updated_at=?2 WHERE id=?3", params![notes, now(), id])?;
    Ok(())
}

pub fn update_notes(conn: &Connection, id: i64, notes: &str) -> AppResult<()> {
    conn.execute("UPDATE person SET notes=?1, updated_at=?2 WHERE id=?3", params![notes, now(), id])?;
    Ok(())
}

/// Soft delete. Relationships stay in place so `restore` brings everything back.
pub fn delete(conn: &Connection, id: i64) -> AppResult<()> {
    conn.execute("UPDATE person SET deleted_at=?1, updated_at=?1 WHERE id=?2 AND deleted_at IS NULL", params![now(), id])?;
    Ok(())
}

pub fn restore(conn: &Connection, id: i64) -> AppResult<()> {
    conn.execute("UPDATE person SET deleted_at=NULL, updated_at=?1 WHERE id=?2", params![now(), id])?;
    Ok(())
}

pub fn exists(conn: &Connection, id: i64) -> AppResult<bool> {
    Ok(conn.query_row("SELECT 1 FROM person WHERE id=?1 AND deleted_at IS NULL", [id], |_| Ok(())).optional()?.is_some())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::test_db;

    fn input(given: &str, surname: &str) -> PersonInput {
        PersonInput { given_names: given.into(), surname: surname.into(), ..Default::default() }
    }

    #[test]
    fn search_matches_every_word_across_name_fields() {
        let db = test_db();
        let mk = |g: &str, sn: &str, maiden: &str, nick: &str| {
            create(&db.conn, &PersonInput { given_names: g.into(), surname: sn.into(), maiden_name: maiden.into(), nickname: nick.into(), ..Default::default() }).unwrap()
        };
        mk("Helen Marie", "Pellano", "", "");
        mk("Helen", "Smith", "Pellano", "");
        mk("Mary", "Pellano", "", "Helen");
        mk("Helen", "Jones", "", "");
        mk("George", "Pellano", "", "");
        let names = |q: &str| list(&db.conn, q).unwrap().len();
        assert_eq!(names("helen pellano"), 3, "middle name, maiden name and nickname all count");
        assert_eq!(names("pellano helen"), 3, "word order does not matter");
        assert_eq!(names("pellano"), 4);
        assert_eq!(names("  Helen  "), 4);
        assert_eq!(names("helen pellano jones"), 0);
        assert_eq!(names(""), 5);
    }

    #[test]
    fn create_list_search_delete_restore() {
        let db = test_db();
        let a = create(&db.conn, &input("John", "Smith")).unwrap();
        let _b = create(&db.conn, &input("Mary", "Jones")).unwrap();

        let all = list(&db.conn, "").unwrap();
        assert_eq!(all.iter().map(|p| p.surname.as_str()).collect::<Vec<_>>(), vec!["Jones", "Smith"]);

        assert_eq!(list(&db.conn, "john sm").unwrap().len(), 1);
        assert_eq!(list(&db.conn, "smith john").unwrap().len(), 1);
        assert_eq!(list(&db.conn, "zzz").unwrap().len(), 0);

        delete(&db.conn, a).unwrap();
        assert_eq!(list(&db.conn, "").unwrap().len(), 1);
        assert!(get(&db.conn, a).is_err());
        restore(&db.conn, a).unwrap();
        assert_eq!(list(&db.conn, "").unwrap().len(), 2);
    }

    #[test]
    fn requires_a_name() {
        let db = test_db();
        assert!(create(&db.conn, &input("  ", "")).is_err());
    }

    #[test]
    fn update_changes_fields() {
        let db = test_db();
        let id = create(&db.conn, &input("Jon", "Smith")).unwrap();
        let mut i = input("John", "Smith");
        i.is_living = false;
        update(&db.conn, id, &i).unwrap();
        let p = get(&db.conn, id).unwrap();
        assert_eq!(p.given_names, "John");
        assert!(!p.is_living);
    }
}
