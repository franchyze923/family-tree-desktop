//! The "to find out" list: which standard facts are missing for each person,
//! minus the ones someone has marked as "couldn't find".

use std::collections::{HashMap, HashSet};

use rusqlite::{params, Connection};

use crate::error::{AppError, AppResult};
use crate::models::{Dismissal, Gap, PersonResearch, PersonSummary, ResearchReport, ResearchRow};

use super::{families, now, people};

/// Every item we can look for, in display order. The first element is the item key.
pub const ITEMS: &[(&str, &str)] = &[
    ("birth_date", "Birth date"),
    ("birth_place", "Birth place"),
    ("death_date", "Death date"),
    ("death_place", "Death place"),
    ("burial_place", "Burial place"),
    ("father", "Father"),
    ("mother", "Mother"),
    ("marriage_date", "Marriage date"),
    ("marriage_place", "Marriage place"),
    ("photo", "Photo"),
];

const SETTING_KEY: &str = "research_items";

pub fn label_for(item: &str) -> &'static str {
    ITEMS.iter().find(|(k, _)| *k == item).map(|(_, l)| *l).unwrap_or("Other")
}

pub fn enabled_items(conn: &Connection) -> AppResult<Vec<String>> {
    use rusqlite::OptionalExtension;
    let stored: Option<String> = conn.query_row("SELECT value FROM setting WHERE key=?1", [SETTING_KEY], |r| r.get(0)).optional()?;
    Ok(match stored {
        Some(json) => serde_json::from_str(&json).unwrap_or_else(|_| ITEMS.iter().map(|(k, _)| k.to_string()).collect()),
        None => ITEMS.iter().map(|(k, _)| k.to_string()).collect(),
    })
}

pub fn set_enabled_items(conn: &Connection, items: &[String]) -> AppResult<()> {
    let valid: Vec<&String> = items.iter().filter(|i| ITEMS.iter().any(|(k, _)| k == i)).collect();
    let json = serde_json::to_string(&valid).map_err(|e| AppError::Other(e.to_string()))?;
    conn.execute(
        "INSERT INTO setting (key, value) VALUES (?1, ?2) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        params![SETTING_KEY, json],
    )?;
    Ok(())
}

pub fn dismiss(conn: &Connection, person_id: i64, key: &str, note: &str) -> AppResult<()> {
    conn.execute(
        "INSERT INTO research_dismissal (person_id, gap_key, note, created_at) VALUES (?1, ?2, ?3, ?4)
         ON CONFLICT(person_id, gap_key) DO UPDATE SET note = excluded.note",
        params![person_id, key, note.trim(), now()],
    )?;
    Ok(())
}

pub fn undismiss(conn: &Connection, person_id: i64, key: &str) -> AppResult<()> {
    conn.execute("DELETE FROM research_dismissal WHERE person_id=?1 AND gap_key=?2", params![person_id, key])?;
    Ok(())
}

fn item_of(key: &str) -> &str {
    key.split(':').next().unwrap_or(key)
}

struct Ctx {
    enabled: HashSet<String>,
    dismissed: HashMap<i64, Vec<(String, String, String)>>, // person -> (key, note, created_at)
    /// (person_id, kind) -> (has_date, has_place)
    events: HashMap<(i64, String), (bool, bool)>,
    /// family_id -> (has marriage date, has marriage place)
    marriages: HashMap<i64, (bool, bool)>,
    with_photo: HashSet<i64>,
    graph: crate::models::TreeGraph,
    birth_place: HashMap<i64, String>,
    death_place: HashMap<i64, String>,
}

fn load_ctx(conn: &Connection) -> AppResult<Ctx> {
    let enabled: HashSet<String> = enabled_items(conn)?.into_iter().collect();

    let mut dismissed: HashMap<i64, Vec<(String, String, String)>> = HashMap::new();
    let mut stmt = conn.prepare("SELECT person_id, gap_key, note, created_at FROM research_dismissal")?;
    for row in stmt.query_map([], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?, r.get::<_, String>(2)?, r.get::<_, String>(3)?)))? {
        let (pid, key, note, at) = row?;
        dismissed.entry(pid).or_default().push((key, note, at));
    }

    let mut events: HashMap<(i64, String), (bool, bool)> = HashMap::new();
    let mut marriages: HashMap<i64, (bool, bool)> = HashMap::new();
    let mut death_place: HashMap<i64, String> = HashMap::new();
    let mut birth_place: HashMap<i64, String> = HashMap::new();
    let mut stmt = conn.prepare("SELECT owner_type, owner_id, kind, date_text <> '', place <> '', place FROM event")?;
    for row in stmt.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?, r.get::<_, String>(2)?, r.get::<_, bool>(3)?, r.get::<_, bool>(4)?, r.get::<_, String>(5)?)))? {
        let (owner_type, owner_id, kind, has_date, has_place, place) = row?;
        if owner_type == "person" {
            let e = events.entry((owner_id, kind.clone())).or_insert((false, false));
            e.0 |= has_date;
            e.1 |= has_place;
            if kind == "death" && has_place {
                death_place.entry(owner_id).or_insert(place);
            } else if kind == "birth" && has_place {
                birth_place.entry(owner_id).or_insert(place);
            }
        } else if kind == "marriage" {
            let e = marriages.entry(owner_id).or_insert((false, false));
            e.0 |= has_date;
            e.1 |= has_place;
        }
    }

    let mut with_photo: HashSet<i64> = HashSet::new();
    let mut stmt = conn.prepare("SELECT DISTINCT l.owner_id FROM media_link l JOIN media m ON m.id = l.media_id WHERE l.owner_type='person' AND m.deleted_at IS NULL")?;
    for row in stmt.query_map([], |r| r.get::<_, i64>(0))? {
        with_photo.insert(row?);
    }

    let graph = families::graph(conn)?;
    Ok(Ctx { enabled, dismissed, events, marriages, with_photo, graph, birth_place, death_place })
}

fn gaps_for(ctx: &Ctx, p: &PersonSummary) -> Vec<Gap> {
    let mut out = Vec::new();
    let dismissed: HashSet<&str> = ctx.dismissed.get(&p.id).map(|v| v.iter().map(|(k, _, _)| k.as_str()).collect()).unwrap_or_default();
    let on = |item: &str| ctx.enabled.contains(item);
    let mut push = |key: String, family_id: Option<i64>| {
        if dismissed.contains(key.as_str()) {
            return;
        }
        let item = item_of(&key).to_string();
        out.push(Gap { person_id: p.id, label: label_for(&item).to_string(), item, key, family_id });
    };

    let ev = |kind: &str| ctx.events.get(&(p.id, kind.to_string())).copied().unwrap_or((false, false));
    let (bd, bp) = ev("birth");
    if on("birth_date") && !bd { push("birth_date".into(), None); }
    if on("birth_place") && !bp { push("birth_place".into(), None); }
    if !p.is_living {
        let (dd, dp) = ev("death");
        let (_, burp) = ev("burial");
        if on("death_date") && !dd { push("death_date".into(), None); }
        if on("death_place") && !dp { push("death_place".into(), None); }
        if on("burial_place") && !burp { push("burial_place".into(), None); }
    }

    // Parents: look at the first family this person is a child of.
    let parent_family = ctx.graph.families.iter().find(|f| f.children.iter().any(|c| c.person_id == p.id));
    let sex_of = |id: Option<i64>| id.and_then(|i| ctx.graph.people.iter().find(|q| q.id == i)).map(|q| q.sex.as_str());
    let (has_father, has_mother, parents) = match parent_family {
        None => (false, false, 0),
        Some(f) => {
            let sexes = [sex_of(f.partner1_id), sex_of(f.partner2_id)];
            let n = sexes.iter().filter(|s| s.is_some()).count();
            let father = sexes.iter().any(|s| *s == Some("male")) || (n == 2 && !sexes.iter().any(|s| *s == Some("female")));
            let mother = sexes.iter().any(|s| *s == Some("female")) || (n == 2 && !sexes.iter().any(|s| *s == Some("male")));
            (father || n == 2, mother || n == 2, n)
        }
    };
    if on("father") && !has_father && parents < 2 { push("father".into(), None); }
    if on("mother") && !has_mother && parents < 2 { push("mother".into(), None); }

    // Marriages: reported once per family, on the first partner.
    for f in ctx.graph.families.iter().filter(|f| f.partner1_id.is_some() && f.partner2_id.is_some()) {
        let owner = f.partner1_id.unwrap();
        if owner != p.id {
            continue;
        }
        let (md, mp) = ctx.marriages.get(&f.id).copied().unwrap_or((false, false));
        if on("marriage_date") && !md { push(format!("marriage_date:{}", f.id), Some(f.id)); }
        if on("marriage_place") && !mp { push(format!("marriage_place:{}", f.id), Some(f.id)); }
    }

    if on("photo") && !ctx.with_photo.contains(&p.id) { push("photo".into(), None); }
    out
}

pub fn report(conn: &Connection) -> AppResult<ResearchReport> {
    let ctx = load_ctx(conn)?;
    let mut rows = Vec::new();
    let mut total = 0;
    for p in &ctx.graph.people {
        let gaps = gaps_for(&ctx, p);
        if gaps.is_empty() {
            continue;
        }
        total += gaps.len();
        rows.push(ResearchRow {
            person: p.clone(),
            birth_place: ctx.birth_place.get(&p.id).cloned().unwrap_or_default(),
            death_place: ctx.death_place.get(&p.id).cloned().unwrap_or_default(),
            gaps,
        });
    }
    let mut enabled: Vec<String> = ctx.enabled.into_iter().collect();
    enabled.sort_by_key(|k| ITEMS.iter().position(|(i, _)| i == k).unwrap_or(99));
    Ok(ResearchReport { rows, total, enabled })
}

pub fn for_person(conn: &Connection, person_id: i64) -> AppResult<PersonResearch> {
    let ctx = load_ctx(conn)?;
    let summary = people::summary(conn, person_id)?.ok_or_else(|| AppError::NotFound("That person is no longer in the tree.".into()))?;
    let gaps = gaps_for(&ctx, &summary);
    let dismissed = ctx
        .dismissed
        .get(&person_id)
        .map(|v| {
            v.iter()
                .map(|(key, note, created_at)| Dismissal { label: label_for(item_of(key)).to_string(), key: key.clone(), note: note.clone(), created_at: created_at.clone() })
                .collect()
        })
        .unwrap_or_default();
    Ok(PersonResearch { gaps, dismissed })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::{events, families, media, test_db};
    use crate::models::{EventInput, PersonInput};

    fn person(conn: &Connection, g: &str, sex: &str, living: bool) -> i64 {
        people::create(conn, &PersonInput { given_names: g.into(), surname: "T".into(), sex: sex.into(), is_living: living, ..Default::default() }).unwrap()
    }

    fn keys(gaps: &[Gap]) -> Vec<String> {
        gaps.iter().map(|g| g.key.clone()).collect()
    }

    #[test]
    fn deceased_person_with_nothing_recorded_has_all_gaps() {
        let db = test_db();
        let c = &db.conn;
        let id = person(c, "Old", "male", false);
        let r = for_person(c, id).unwrap();
        assert_eq!(keys(&r.gaps), vec!["birth_date", "birth_place", "death_date", "death_place", "burial_place", "father", "mother", "photo"]);
    }

    #[test]
    fn living_person_is_not_asked_for_death_or_burial() {
        let db = test_db();
        let c = &db.conn;
        let id = person(c, "Young", "female", true);
        let r = for_person(c, id).unwrap();
        assert!(!r.gaps.iter().any(|g| g.item.starts_with("death") || g.item == "burial_place"));
    }

    #[test]
    fn facts_parents_marriage_and_photo_close_gaps() {
        let db = test_db();
        let c = &db.conn;
        let dad = person(c, "Dad", "male", false);
        let mum = person(c, "Mum", "female", false);
        let kid = person(c, "Kid", "unknown", true);
        let fid = families::create(c, Some(dad), Some(mum)).unwrap();
        families::add_child(c, fid, kid, "biological").unwrap();
        events::create(c, "person", kid, &EventInput { kind: "birth".into(), date_text: "1950".into(), place: "Boston".into(), ..Default::default() }).unwrap();
        events::create(c, "person", dad, &EventInput { kind: "burial".into(), place: "Oak Hill".into(), ..Default::default() }).unwrap();
        events::create(c, "family", fid, &EventInput { kind: "marriage".into(), date_text: "1948".into(), ..Default::default() }).unwrap();
        let mid = media::insert(c, &crate::media::process_bytes(&crate::media::test_png(32, 32)).unwrap()).unwrap();
        media::link(c, mid, "person", kid).unwrap();

        assert!(for_person(c, kid).unwrap().gaps.is_empty(), "kid has birth, both parents, a photo and is living");

        let dad_gaps = keys(&for_person(c, dad).unwrap().gaps);
        assert!(!dad_gaps.contains(&"burial_place".to_string()));
        assert!(dad_gaps.contains(&format!("marriage_place:{fid}")), "marriage place missing, reported on partner1");
        assert!(!dad_gaps.contains(&format!("marriage_date:{fid}")));
        let mum_gaps = keys(&for_person(c, mum).unwrap().gaps);
        assert!(!mum_gaps.iter().any(|k| k.starts_with("marriage")), "marriage gaps are not duplicated on partner2");
    }

    #[test]
    fn dismissals_hide_gaps_and_can_be_undone() {
        let db = test_db();
        let c = &db.conn;
        let id = person(c, "Old", "male", false);
        dismiss(c, id, "burial_place", "cemetery records lost in 1910 fire").unwrap();
        dismiss(c, id, "father", "").unwrap();
        dismiss(c, id, "mother", "").unwrap();
        let r = for_person(c, id).unwrap();
        assert!(!keys(&r.gaps).iter().any(|k| k == "burial_place" || k == "father" || k == "mother"));
        assert_eq!(r.dismissed.len(), 3);
        assert_eq!(r.dismissed.iter().find(|d| d.key == "burial_place").unwrap().note, "cemetery records lost in 1910 fire");
        undismiss(c, id, "burial_place").unwrap();
        assert!(keys(&for_person(c, id).unwrap().gaps).contains(&"burial_place".to_string()));
    }

    #[test]
    fn enabled_items_filter_the_report() {
        let db = test_db();
        let c = &db.conn;
        person(c, "A", "male", false);
        person(c, "B", "female", false);
        set_enabled_items(c, &["burial_place".to_string(), "bogus".to_string()]).unwrap();
        let rep = report(c).unwrap();
        assert_eq!(rep.enabled, vec!["burial_place"]);
        assert_eq!(rep.total, 2);
        assert!(rep.rows.iter().all(|r| r.gaps.iter().all(|g| g.item == "burial_place")));
    }
}
