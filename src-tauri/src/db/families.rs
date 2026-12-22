use rusqlite::{params, Connection, OptionalExtension};

use crate::error::{AppError, AppResult};
use crate::models::{Family, FamilyChild, GraphChild, GraphFamily, TreeGraph};

use super::{events, now, people};

fn load(conn: &Connection, id: i64) -> AppResult<Family> {
    let (p1, p2, notes): (Option<i64>, Option<i64>, String) = conn
        .query_row("SELECT partner1_id, partner2_id, notes FROM family WHERE id=?1 AND deleted_at IS NULL", [id], |r| {
            Ok((r.get(0)?, r.get(1)?, r.get(2)?))
        })
        .optional()?
        .ok_or_else(|| AppError::NotFound("That family no longer exists.".into()))?;

    let mut stmt = conn.prepare(
        "SELECT fc.person_id, fc.relationship, fc.sort_order FROM family_child fc
         JOIN person p ON p.id = fc.person_id AND p.deleted_at IS NULL
         WHERE fc.family_id=?1 ORDER BY fc.sort_order, fc.person_id",
    )?;
    let rows: Vec<(i64, String, i64)> =
        stmt.query_map([id], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))?.collect::<Result<Vec<_>, _>>()?;
    let mut children = Vec::new();
    for (pid, relationship, sort_order) in rows {
        if let Some(person) = people::summary(conn, pid)? {
            children.push(FamilyChild { person, relationship, sort_order });
        }
    }
    // Children in birth order when we know it.
    children.sort_by_key(|c| (c.sort_order, c.person.birth_sort.unwrap_or(i64::MAX), c.person.id));

    let partner = |pid: Option<i64>| -> AppResult<_> {
        match pid {
            Some(pid) => people::summary(conn, pid),
            None => Ok(None),
        }
    };

    Ok(Family { id, partner1: partner(p1)?, partner2: partner(p2)?, children, events: events::list(conn, "family", id)?, notes })
}

pub fn get(conn: &Connection, id: i64) -> AppResult<Family> {
    load(conn, id)
}

pub fn create(conn: &Connection, partner1: Option<i64>, partner2: Option<i64>) -> AppResult<i64> {
    if partner1.is_none() && partner2.is_none() {
        return Err(AppError::Invalid("A family needs at least one parent.".into()));
    }
    if partner1.is_some() && partner1 == partner2 {
        return Err(AppError::Invalid("A person cannot be their own spouse.".into()));
    }
    for p in [partner1, partner2].into_iter().flatten() {
        if !people::exists(conn, p)? {
            return Err(AppError::NotFound("That person is no longer in the tree.".into()));
        }
    }
    let ts = now();
    conn.execute(
        "INSERT INTO family (partner1_id, partner2_id, created_at, updated_at) VALUES (?1, ?2, ?3, ?3)",
        params![partner1, partner2, ts],
    )?;
    Ok(conn.last_insert_rowid())
}

/// Families where the person is a partner, oldest marriage first.
pub fn for_partner(conn: &Connection, person_id: i64) -> AppResult<Vec<Family>> {
    let mut stmt = conn.prepare(
        "SELECT f.id FROM family f
         WHERE f.deleted_at IS NULL AND (f.partner1_id=?1 OR f.partner2_id=?1)
         ORDER BY (SELECT MIN(e.date_sort) FROM event e WHERE e.owner_type='family' AND e.owner_id=f.id) IS NULL,
                  (SELECT MIN(e.date_sort) FROM event e WHERE e.owner_type='family' AND e.owner_id=f.id), f.id",
    )?;
    let ids: Vec<i64> = stmt.query_map([person_id], |r| r.get(0))?.collect::<Result<Vec<_>, _>>()?;
    ids.into_iter().map(|id| load(conn, id)).collect()
}

/// Families where the person is a child.
pub fn for_child(conn: &Connection, person_id: i64) -> AppResult<Vec<Family>> {
    let mut stmt = conn.prepare(
        "SELECT fc.family_id FROM family_child fc JOIN family f ON f.id = fc.family_id
         WHERE fc.person_id=?1 AND f.deleted_at IS NULL ORDER BY fc.family_id",
    )?;
    let ids: Vec<i64> = stmt.query_map([person_id], |r| r.get(0))?.collect::<Result<Vec<_>, _>>()?;
    ids.into_iter().map(|id| load(conn, id)).collect()
}

pub fn add_child(conn: &Connection, family_id: i64, child_id: i64, relationship: &str) -> AppResult<()> {
    if !["biological", "adopted", "step", "foster"].contains(&relationship) {
        return Err(AppError::Invalid("Unknown child relationship.".into()));
    }
    let (p1, p2): (Option<i64>, Option<i64>) = conn
        .query_row("SELECT partner1_id, partner2_id FROM family WHERE id=?1 AND deleted_at IS NULL", [family_id], |r| Ok((r.get(0)?, r.get(1)?)))
        .optional()?
        .ok_or_else(|| AppError::NotFound("That family no longer exists.".into()))?;
    if p1 == Some(child_id) || p2 == Some(child_id) {
        return Err(AppError::Invalid("A person cannot be their own child.".into()));
    }
    if !people::exists(conn, child_id)? {
        return Err(AppError::NotFound("That person is no longer in the tree.".into()));
    }
    if is_ancestor(conn, child_id, family_id)? {
        return Err(AppError::Invalid("That would make someone their own ancestor.".into()));
    }
    let next: i64 = conn.query_row("SELECT COALESCE(MAX(sort_order), -1) + 1 FROM family_child WHERE family_id=?1", [family_id], |r| r.get(0))?;
    conn.execute(
        "INSERT OR IGNORE INTO family_child (family_id, person_id, sort_order, relationship) VALUES (?1, ?2, ?3, ?4)",
        params![family_id, child_id, next, relationship],
    )?;
    touch(conn, family_id)
}

pub fn remove_child(conn: &Connection, family_id: i64, child_id: i64) -> AppResult<()> {
    conn.execute("DELETE FROM family_child WHERE family_id=?1 AND person_id=?2", params![family_id, child_id])?;
    touch(conn, family_id)
}

/// Fill an empty partner slot. Errors if both are taken.
pub fn set_partner(conn: &Connection, family_id: i64, person_id: i64) -> AppResult<()> {
    let (p1, p2): (Option<i64>, Option<i64>) = conn
        .query_row("SELECT partner1_id, partner2_id FROM family WHERE id=?1 AND deleted_at IS NULL", [family_id], |r| Ok((r.get(0)?, r.get(1)?)))
        .optional()?
        .ok_or_else(|| AppError::NotFound("That family no longer exists.".into()))?;
    if p1 == Some(person_id) || p2 == Some(person_id) {
        return Ok(());
    }
    let is_child: bool = conn
        .query_row("SELECT 1 FROM family_child WHERE family_id=?1 AND person_id=?2", params![family_id, person_id], |_| Ok(()))
        .optional()?
        .is_some();
    if is_child {
        return Err(AppError::Invalid("That person is a child in this family.".into()));
    }
    let col = match (p1, p2) {
        (None, _) => "partner1_id",
        (_, None) => "partner2_id",
        _ => return Err(AppError::Invalid("This family already has two parents.".into())),
    };
    conn.execute(&format!("UPDATE family SET {col}=?1, updated_at=?2 WHERE id=?3"), params![person_id, now(), family_id])?;
    Ok(())
}

pub fn update_notes(conn: &Connection, id: i64, notes: &str) -> AppResult<()> {
    conn.execute("UPDATE family SET notes=?1, updated_at=?2 WHERE id=?3", params![notes, now(), id])?;
    Ok(())
}

pub fn delete(conn: &Connection, id: i64) -> AppResult<()> {
    conn.execute("UPDATE family SET deleted_at=?1, updated_at=?1 WHERE id=?2", params![now(), id])?;
    Ok(())
}

/// Every live person and family, for the chart.
pub fn graph(conn: &Connection) -> AppResult<TreeGraph> {
    let people = people::list(conn, "")?;
    let mut stmt = conn.prepare(
        "SELECT f.id, f.partner1_id, f.partner2_id,
                (SELECT e.date_text FROM event e WHERE e.owner_type='family' AND e.owner_id=f.id AND e.kind='marriage' ORDER BY e.sort_order, e.id LIMIT 1)
         FROM family f WHERE f.deleted_at IS NULL ORDER BY f.id",
    )?;
    let rows: Vec<(i64, Option<i64>, Option<i64>, Option<String>)> = stmt
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)))?
        .collect::<Result<Vec<_>, _>>()?;
    let mut child_stmt = conn.prepare(
        "SELECT fc.person_id, fc.relationship FROM family_child fc
         JOIN person p ON p.id = fc.person_id AND p.deleted_at IS NULL
         WHERE fc.family_id=?1 ORDER BY fc.sort_order, fc.person_id",
    )?;
    let alive = |id: Option<i64>| id.filter(|i| people.iter().any(|p| p.id == *i));
    let mut families = Vec::with_capacity(rows.len());
    for (id, p1, p2, marriage) in rows {
        let children = child_stmt
            .query_map([id], |r| Ok(GraphChild { person_id: r.get(0)?, relationship: r.get(1)? }))?
            .collect::<Result<Vec<_>, _>>()?;
        let (p1, p2) = (alive(p1), alive(p2));
        if p1.is_none() && p2.is_none() && children.is_empty() {
            continue;
        }
        families.push(GraphFamily {
            id,
            partner1_id: p1,
            partner2_id: p2,
            children,
            marriage_display: marriage.map(|t| crate::dates::parse_date(&t).display).unwrap_or_default(),
        });
    }
    Ok(TreeGraph { people, families })
}

fn touch(conn: &Connection, family_id: i64) -> AppResult<()> {
    conn.execute("UPDATE family SET updated_at=?1 WHERE id=?2", params![now(), family_id])?;
    Ok(())
}

/// True if `person_id` is a partner in `family_id` or an ancestor of one of its partners.
fn is_ancestor(conn: &Connection, person_id: i64, family_id: i64) -> AppResult<bool> {
    let mut stack: Vec<i64> = vec![family_id];
    let mut seen = std::collections::HashSet::new();
    while let Some(fid) = stack.pop() {
        if !seen.insert(fid) {
            continue;
        }
        let (p1, p2): (Option<i64>, Option<i64>) = match conn
            .query_row("SELECT partner1_id, partner2_id FROM family WHERE id=?1", [fid], |r| Ok((r.get(0)?, r.get(1)?)))
            .optional()?
        {
            Some(v) => v,
            None => continue,
        };
        for p in [p1, p2].into_iter().flatten() {
            if p == person_id {
                return Ok(true);
            }
            let mut stmt = conn.prepare("SELECT family_id FROM family_child WHERE person_id=?1")?;
            let parents: Vec<i64> = stmt.query_map([p], |r| r.get(0))?.collect::<Result<Vec<_>, _>>()?;
            stack.extend(parents);
        }
    }
    Ok(false)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::test_db;
    use crate::models::PersonInput;

    fn person(conn: &Connection, g: &str, s: &str) -> i64 {
        people::create(conn, &PersonInput { given_names: g.into(), surname: s.into(), ..Default::default() }).unwrap()
    }

    #[test]
    fn family_with_children() {
        let db = test_db();
        let c = &db.conn;
        let dad = person(c, "John", "Smith");
        let mum = person(c, "Mary", "Smith");
        let kid1 = person(c, "Anne", "Smith");
        let kid2 = person(c, "Bob", "Smith");
        let fid = create(c, Some(dad), Some(mum)).unwrap();
        add_child(c, fid, kid1, "biological").unwrap();
        add_child(c, fid, kid2, "adopted").unwrap();

        let fam = get(c, fid).unwrap();
        assert_eq!(fam.partner1.unwrap().id, dad);
        assert_eq!(fam.children.len(), 2);
        assert_eq!(fam.children[1].relationship, "adopted");

        assert_eq!(for_partner(c, dad).unwrap().len(), 1);
        assert_eq!(for_child(c, kid1).unwrap().len(), 1);
        assert_eq!(for_child(c, dad).unwrap().len(), 0);

        remove_child(c, fid, kid2).unwrap();
        assert_eq!(get(c, fid).unwrap().children.len(), 1);
    }

    #[test]
    fn prevents_cycles_and_self_relations() {
        let db = test_db();
        let c = &db.conn;
        let gp = person(c, "Grand", "Pa");
        let dad = person(c, "Dad", "Pa");
        let kid = person(c, "Kid", "Pa");
        let f1 = create(c, Some(gp), None).unwrap();
        add_child(c, f1, dad, "biological").unwrap();
        let f2 = create(c, Some(dad), None).unwrap();
        add_child(c, f2, kid, "biological").unwrap();

        let f3 = create(c, Some(kid), None).unwrap();
        assert!(add_child(c, f3, gp, "biological").is_err(), "grandparent as grandchild's child");
        assert!(add_child(c, f2, dad, "biological").is_err(), "own child");
        assert!(create(c, Some(dad), Some(dad)).is_err(), "own spouse");
    }

    #[test]
    fn set_partner_fills_empty_slot_only() {
        let db = test_db();
        let c = &db.conn;
        let a = person(c, "A", "X");
        let b = person(c, "B", "X");
        let d = person(c, "D", "X");
        let fid = create(c, Some(a), None).unwrap();
        set_partner(c, fid, b).unwrap();
        assert!(set_partner(c, fid, d).is_err());
        let fam = get(c, fid).unwrap();
        assert_eq!(fam.partner2.unwrap().id, b);
    }

    #[test]
    fn graph_lists_everyone_and_every_union() {
        let db = test_db();
        let c = &db.conn;
        let dad = person(c, "John", "Smith");
        let mum = person(c, "Mary", "Smith");
        let kid = person(c, "Anne", "Smith");
        let fid = create(c, Some(dad), Some(mum)).unwrap();
        add_child(c, fid, kid, "biological").unwrap();
        let g = graph(c).unwrap();
        assert_eq!(g.people.len(), 3);
        assert_eq!(g.families.len(), 1);
        assert_eq!(g.families[0].children[0].person_id, kid);
        assert_eq!(g.families[0].partner1_id, Some(dad));
    }

    #[test]
    fn deleted_people_disappear_from_families() {
        let db = test_db();
        let c = &db.conn;
        let a = person(c, "A", "X");
        let kid = person(c, "K", "X");
        let fid = create(c, Some(a), None).unwrap();
        add_child(c, fid, kid, "biological").unwrap();
        people::delete(c, kid).unwrap();
        assert!(get(c, fid).unwrap().children.is_empty());
        people::restore(c, kid).unwrap();
        assert_eq!(get(c, fid).unwrap().children.len(), 1);
    }
}
