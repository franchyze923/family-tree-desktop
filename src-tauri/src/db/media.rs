use rusqlite::{params, Connection, OptionalExtension, Row};

use crate::error::{AppError, AppResult};
use crate::media::ProcessedImage;
use crate::models::MediaInfo;

use super::now;

fn from_row(r: &Row) -> rusqlite::Result<MediaInfo> {
    let date_text: String = r.get("date_text")?;
    Ok(MediaInfo {
        id: r.get("id")?,
        caption: r.get("caption")?,
        date_display: crate::dates::parse_date(&date_text).display,
        date_text,
        width: r.get("width")?,
        height: r.get("height")?,
        mime: r.get("mime")?,
        created_at: r.get("created_at")?,
    })
}

fn check_owner(owner_type: &str) -> AppResult<()> {
    if ["person", "family", "event"].contains(&owner_type) { Ok(()) } else { Err(AppError::Invalid("Unknown photo owner.".into())) }
}

pub fn insert(conn: &Connection, img: &ProcessedImage) -> AppResult<i64> {
    insert_with_hash(conn, img, None)
}

pub fn insert_with_hash(conn: &Connection, img: &ProcessedImage, content_hash: Option<&str>) -> AppResult<i64> {
    conn.execute(
        "INSERT INTO media (kind, original, thumbnail, mime, width, height, created_at, content_hash) VALUES ('photo', ?1, ?2, ?3, ?4, ?5, ?6, ?7)",
        params![img.original, img.thumbnail, img.mime, img.width, img.height, now(), content_hash],
    )?;
    Ok(conn.last_insert_rowid())
}

/// A photo already stored from a file with this fingerprint, if any.
pub fn find_by_hash(conn: &Connection, content_hash: &str) -> AppResult<Option<i64>> {
    Ok(conn
        .query_row("SELECT id FROM media WHERE content_hash=?1 AND deleted_at IS NULL ORDER BY id LIMIT 1", [content_hash], |r| r.get(0))
        .optional()?)
}

pub fn link(conn: &Connection, media_id: i64, owner_type: &str, owner_id: i64) -> AppResult<()> {
    check_owner(owner_type)?;
    let next: i64 = conn.query_row(
        "SELECT COALESCE(MAX(sort_order), -1) + 1 FROM media_link WHERE owner_type=?1 AND owner_id=?2",
        params![owner_type, owner_id],
        |r| r.get(0),
    )?;
    conn.execute(
        "INSERT OR IGNORE INTO media_link (media_id, owner_type, owner_id, sort_order) VALUES (?1, ?2, ?3, ?4)",
        params![media_id, owner_type, owner_id, next],
    )?;
    Ok(())
}

/// Remove a photo from one person/family. When nothing links to it any more it is
/// soft-deleted, so a restore is possible.
pub fn unlink(conn: &Connection, media_id: i64, owner_type: &str, owner_id: i64) -> AppResult<()> {
    check_owner(owner_type)?;
    conn.execute(
        "DELETE FROM media_link WHERE media_id=?1 AND owner_type=?2 AND owner_id=?3",
        params![media_id, owner_type, owner_id],
    )?;
    if owner_type == "person" {
        conn.execute("UPDATE person SET profile_media_id=NULL WHERE id=?1 AND profile_media_id=?2", params![owner_id, media_id])?;
    }
    let remaining: i64 = conn.query_row("SELECT COUNT(*) FROM media_link WHERE media_id=?1", [media_id], |r| r.get(0))?;
    if remaining == 0 {
        conn.execute("UPDATE media SET deleted_at=?1 WHERE id=?2", params![now(), media_id])?;
    }
    Ok(())
}

pub fn restore(conn: &Connection, media_id: i64, owner_type: &str, owner_id: i64) -> AppResult<()> {
    conn.execute("UPDATE media SET deleted_at=NULL WHERE id=?1", [media_id])?;
    link(conn, media_id, owner_type, owner_id)
}

pub fn list_for(conn: &Connection, owner_type: &str, owner_id: i64) -> AppResult<Vec<MediaInfo>> {
    check_owner(owner_type)?;
    let mut stmt = conn.prepare(
        "SELECT m.* FROM media m JOIN media_link l ON l.media_id = m.id
         WHERE l.owner_type=?1 AND l.owner_id=?2 AND m.deleted_at IS NULL
         ORDER BY m.date_sort IS NULL, m.date_sort, l.sort_order, m.id",
    )?;
    let rows = stmt.query_map(params![owner_type, owner_id], from_row)?.collect::<Result<Vec<_>, _>>()?;
    Ok(rows)
}

pub fn get(conn: &Connection, id: i64) -> AppResult<MediaInfo> {
    conn.query_row("SELECT * FROM media WHERE id=?1 AND deleted_at IS NULL", [id], from_row)
        .optional()?
        .ok_or_else(|| AppError::NotFound("That photo is no longer in the tree.".into()))
}

/// `thumbnail` or `original` bytes with their mime type.
pub fn bytes(conn: &Connection, id: i64, thumbnail: bool) -> AppResult<(Vec<u8>, String)> {
    let col = if thumbnail { "thumbnail" } else { "original" };
    conn.query_row(&format!("SELECT {col}, mime FROM media WHERE id=?1"), [id], |r| Ok((r.get(0)?, r.get(1)?)))
        .optional()?
        .ok_or_else(|| AppError::NotFound("That photo is no longer in the tree.".into()))
}

pub fn update(conn: &Connection, id: i64, caption: &str, date_text: &str) -> AppResult<()> {
    let d = crate::dates::parse_date(date_text);
    conn.execute(
        "UPDATE media SET caption=?1, date_text=?2, date_qualifier=?3, date_sort=?4 WHERE id=?5",
        params![caption.trim(), d.text, d.qualifier.as_str(), d.sort, id],
    )?;
    Ok(())
}

pub fn set_profile(conn: &Connection, person_id: i64, media_id: Option<i64>) -> AppResult<()> {
    if let Some(mid) = media_id {
        let linked: bool = conn
            .query_row("SELECT 1 FROM media_link WHERE media_id=?1 AND owner_type='person' AND owner_id=?2", params![mid, person_id], |_| Ok(()))
            .optional()?
            .is_some();
        if !linked {
            return Err(AppError::Invalid("That photo is not attached to this person.".into()));
        }
    }
    conn.execute("UPDATE person SET profile_media_id=?1, updated_at=?2 WHERE id=?3", params![media_id, now(), person_id])?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::{people, test_db};
    use crate::media::{process_bytes, test_png};
    use crate::models::PersonInput;

    #[test]
    fn attach_list_profile_unlink_restore() {
        let db = test_db();
        let c = &db.conn;
        let pid = people::create(c, &PersonInput { given_names: "A".into(), surname: "B".into(), ..Default::default() }).unwrap();
        let img = process_bytes(&test_png(640, 480)).unwrap();
        let mid = insert(c, &img).unwrap();
        link(c, mid, "person", pid).unwrap();
        assert_eq!(list_for(c, "person", pid).unwrap().len(), 1);

        update(c, mid, "  At the beach ", "Jul 1975").unwrap();
        let info = get(c, mid).unwrap();
        assert_eq!(info.caption, "At the beach");
        assert_eq!(info.date_display, "Jul 1975");

        set_profile(c, pid, Some(mid)).unwrap();
        assert_eq!(people::get(c, pid).unwrap().profile_media_id, Some(mid));

        let (thumb, mime) = bytes(c, mid, true).unwrap();
        assert_eq!(mime, "image/jpeg");
        assert!(!thumb.is_empty());

        unlink(c, mid, "person", pid).unwrap();
        assert!(list_for(c, "person", pid).unwrap().is_empty());
        assert_eq!(people::get(c, pid).unwrap().profile_media_id, None);
        assert!(get(c, mid).is_err(), "orphaned photo is soft-deleted");

        restore(c, mid, "person", pid).unwrap();
        assert_eq!(list_for(c, "person", pid).unwrap().len(), 1);
    }

    #[test]
    fn profile_photo_must_be_attached() {
        let db = test_db();
        let c = &db.conn;
        let a = people::create(c, &PersonInput { given_names: "A".into(), surname: "B".into(), ..Default::default() }).unwrap();
        let b = people::create(c, &PersonInput { given_names: "C".into(), surname: "D".into(), ..Default::default() }).unwrap();
        let mid = insert(c, &process_bytes(&test_png(64, 64)).unwrap()).unwrap();
        link(c, mid, "person", a).unwrap();
        assert!(set_profile(c, b, Some(mid)).is_err());
    }
}
