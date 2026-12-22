use rusqlite::{params, Connection, OptionalExtension, Row};

use crate::dates::{parse_date, DateQualifier};
use crate::error::{AppError, AppResult};
use crate::models::{Event, EventInput};

use super::now;

pub const PERSON_KINDS: &[&str] =
    &["birth", "christening", "death", "burial", "occupation", "residence", "education", "military", "immigration", "custom"];
pub const FAMILY_KINDS: &[&str] = &["marriage", "engagement", "divorce", "separation", "custom"];

fn from_row(r: &Row) -> rusqlite::Result<Event> {
    let date_text: String = r.get("date_text")?;
    let parsed = parse_date(&date_text);
    Ok(Event {
        id: r.get("id")?,
        owner_type: r.get("owner_type")?,
        owner_id: r.get("owner_id")?,
        kind: r.get("kind")?,
        label: r.get("label")?,
        date_text,
        date_qualifier: DateQualifier::parse(&r.get::<_, String>("date_qualifier")?),
        date_sort: r.get("date_sort")?,
        date_sort_end: r.get("date_sort_end")?,
        date_display: parsed.display,
        place: r.get("place")?,
        description: r.get("description")?,
        notes: r.get("notes")?,
        sort_order: r.get("sort_order")?,
    })
}

fn validate(owner_type: &str, input: &EventInput) -> AppResult<()> {
    let allowed = match owner_type {
        "person" => PERSON_KINDS,
        "family" => FAMILY_KINDS,
        _ => return Err(AppError::Invalid("Unknown event owner.".into())),
    };
    if !allowed.contains(&input.kind.as_str()) {
        return Err(AppError::Invalid(format!("'{}' is not a known kind of fact.", input.kind)));
    }
    if input.kind == "custom" && input.label.trim().is_empty() {
        return Err(AppError::Invalid("Please give this fact a name.".into()));
    }
    Ok(())
}

pub fn list(conn: &Connection, owner_type: &str, owner_id: i64) -> AppResult<Vec<Event>> {
    let mut stmt = conn.prepare(
        "SELECT * FROM event WHERE owner_type=?1 AND owner_id=?2
         ORDER BY CASE kind WHEN 'birth' THEN 0 WHEN 'christening' THEN 1 WHEN 'death' THEN 8 WHEN 'burial' THEN 9 ELSE 5 END,
                  date_sort IS NULL, date_sort, sort_order, id",
    )?;
    let rows = stmt.query_map(params![owner_type, owner_id], from_row)?.collect::<Result<Vec<_>, _>>()?;
    Ok(rows)
}

pub fn get(conn: &Connection, id: i64) -> AppResult<Event> {
    conn.query_row("SELECT * FROM event WHERE id=?1", [id], from_row)
        .optional()?
        .ok_or_else(|| AppError::NotFound("That fact no longer exists.".into()))
}

pub fn create(conn: &Connection, owner_type: &str, owner_id: i64, input: &EventInput) -> AppResult<i64> {
    validate(owner_type, input)?;
    let d = parse_date(&input.date_text);
    let ts = now();
    conn.execute(
        "INSERT INTO event (owner_type, owner_id, kind, label, date_text, date_qualifier, date_sort, date_sort_end, place, description, notes, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?12)",
        params![
            owner_type,
            owner_id,
            input.kind,
            input.label.trim(),
            d.text,
            d.qualifier.as_str(),
            d.sort,
            d.sort_end,
            input.place.trim(),
            input.description.trim(),
            input.notes,
            ts
        ],
    )?;
    Ok(conn.last_insert_rowid())
}

pub fn update(conn: &Connection, id: i64, input: &EventInput) -> AppResult<()> {
    let existing = get(conn, id)?;
    validate(&existing.owner_type, input)?;
    let d = parse_date(&input.date_text);
    conn.execute(
        "UPDATE event SET kind=?1, label=?2, date_text=?3, date_qualifier=?4, date_sort=?5, date_sort_end=?6, place=?7, description=?8, notes=?9, updated_at=?10
         WHERE id=?11",
        params![
            input.kind,
            input.label.trim(),
            d.text,
            d.qualifier.as_str(),
            d.sort,
            d.sort_end,
            input.place.trim(),
            input.description.trim(),
            input.notes,
            now(),
            id
        ],
    )?;
    Ok(())
}

pub fn delete(conn: &Connection, id: i64) -> AppResult<()> {
    conn.execute("DELETE FROM event WHERE id=?1", [id])?;
    Ok(())
}

/// Convenience used when creating a person with birth/death typed on the same form:
/// set or replace the single event of `kind`, or remove it when the date and place are blank.
pub fn set_primary(conn: &Connection, owner_type: &str, owner_id: i64, kind: &str, date_text: &str, place: &str) -> AppResult<()> {
    let existing: Option<i64> = conn
        .query_row(
            "SELECT id FROM event WHERE owner_type=?1 AND owner_id=?2 AND kind=?3 ORDER BY sort_order, id LIMIT 1",
            params![owner_type, owner_id, kind],
            |r| r.get(0),
        )
        .optional()?;
    let blank = date_text.trim().is_empty() && place.trim().is_empty();
    match (existing, blank) {
        (Some(id), true) => delete(conn, id),
        (Some(id), false) => {
            let mut e = get(conn, id)?;
            e.date_text = date_text.to_string();
            e.place = place.to_string();
            update(conn, id, &EventInput { kind: kind.into(), label: e.label, date_text: e.date_text, place: e.place, description: e.description, notes: e.notes })
        }
        (None, true) => Ok(()),
        (None, false) => create(conn, owner_type, owner_id, &EventInput { kind: kind.into(), date_text: date_text.into(), place: place.into(), ..Default::default() }).map(|_| ()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::{people, test_db};
    use crate::models::PersonInput;

    #[test]
    fn events_sort_birth_first_death_last() {
        let db = test_db();
        let pid = people::create(&db.conn, &PersonInput { given_names: "A".into(), surname: "B".into(), ..Default::default() }).unwrap();
        create(&db.conn, "person", pid, &EventInput { kind: "death".into(), date_text: "1950".into(), ..Default::default() }).unwrap();
        create(&db.conn, "person", pid, &EventInput { kind: "residence".into(), date_text: "1920".into(), ..Default::default() }).unwrap();
        create(&db.conn, "person", pid, &EventInput { kind: "birth".into(), date_text: "abt 1890".into(), ..Default::default() }).unwrap();
        let kinds: Vec<String> = list(&db.conn, "person", pid).unwrap().into_iter().map(|e| e.kind).collect();
        assert_eq!(kinds, vec!["birth", "residence", "death"]);
    }

    #[test]
    fn stores_parsed_date_fields() {
        let db = test_db();
        let pid = people::create(&db.conn, &PersonInput { given_names: "A".into(), surname: "B".into(), ..Default::default() }).unwrap();
        let id = create(&db.conn, "person", pid, &EventInput { kind: "birth".into(), date_text: "Abt Mar 1890".into(), ..Default::default() }).unwrap();
        let e = get(&db.conn, id).unwrap();
        assert_eq!(e.date_sort, Some(18900300));
        assert_eq!(e.date_qualifier, DateQualifier::About);
        assert_eq!(e.date_display, "about Mar 1890");
        assert_eq!(e.date_text, "Abt Mar 1890");
    }

    #[test]
    fn rejects_wrong_kind_for_owner() {
        let db = test_db();
        assert!(create(&db.conn, "person", 1, &EventInput { kind: "marriage".into(), ..Default::default() }).is_err());
        assert!(create(&db.conn, "family", 1, &EventInput { kind: "birth".into(), ..Default::default() }).is_err());
    }

    #[test]
    fn set_primary_creates_updates_and_removes() {
        let db = test_db();
        let pid = people::create(&db.conn, &PersonInput { given_names: "A".into(), surname: "B".into(), ..Default::default() }).unwrap();
        set_primary(&db.conn, "person", pid, "birth", "1890", "").unwrap();
        set_primary(&db.conn, "person", pid, "birth", "1891", "Boston").unwrap();
        let ev = list(&db.conn, "person", pid).unwrap();
        assert_eq!(ev.len(), 1);
        assert_eq!(ev[0].place, "Boston");
        set_primary(&db.conn, "person", pid, "birth", "", "").unwrap();
        assert!(list(&db.conn, "person", pid).unwrap().is_empty());
    }
}
