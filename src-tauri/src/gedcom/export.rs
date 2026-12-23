//! GEDCOM 5.5.1 export: the way out of the app. Everything in the tree is written as
//! UTF-8 text that Legacy, Family Tree Maker, Ancestry, FamilySearch and the rest can
//! open. Photos cannot live inside a .ged file, so they are copied into a folder next
//! to it and referenced by relative path, the way other programs do it.

use std::collections::HashMap;
use std::path::{Path, PathBuf};

use rusqlite::Connection;
use serde::Serialize;

use crate::dates::{parse_date, DateQualifier, ParsedDate};
use crate::db::sources::{self, Citation};
use crate::db::{events, media, Database};
use crate::error::AppResult;
use crate::models::Event;

#[derive(Debug, Default, Serialize)]
pub struct ExportReport {
    pub path: String,
    pub people: usize,
    pub families: usize,
    pub events: usize,
    pub notes: usize,
    pub sources: usize,
    pub citations: usize,
    pub photos: usize,
    pub links: usize,
    /// Folder the photos were copied into, when photos were included and there were any.
    pub media_folder: Option<String>,
}

/// Writes the open tree to `path`. With `include_photos`, pictures go into
/// "<file name> media" next to it.
pub fn export(db: &Database, path: &Path, include_photos: bool) -> AppResult<ExportReport> {
    let text_and_report = build(&db.conn, path, include_photos)?;
    let (text, report) = text_and_report;
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)?;
    }
    // UTF-8 with a byte-order mark and CRLF line ends: what Windows programs expect.
    let mut bytes = vec![0xEF, 0xBB, 0xBF];
    bytes.extend_from_slice(text.as_bytes());
    std::fs::write(path, bytes)?;
    Ok(report)
}

struct Writer {
    out: String,
}

const MAX_LINE_VALUE: usize = 200;

impl Writer {
    fn new() -> Self {
        Writer { out: String::new() }
    }

    fn raw(&mut self, level: usize, tag: &str, value: &str) {
        self.out.push_str(&level.to_string());
        self.out.push(' ');
        self.out.push_str(tag);
        if !value.is_empty() {
            self.out.push(' ');
            self.out.push_str(value);
        }
        self.out.push_str("\r\n");
    }

    fn record(&mut self, xref: &str, tag: &str) {
        self.out.push_str(&format!("0 @{xref}@ {tag}\r\n"));
    }
}

/// Where to cut a long line: at most MAX_LINE_VALUE bytes, on a char boundary, and not
/// next to a space (readers may trim spaces at the ends of CONC pieces).
fn split_point(s: &str) -> usize {
    if s.len() <= MAX_LINE_VALUE {
        return s.len();
    }
    let mut cut = MAX_LINE_VALUE;
    while cut > 0 && !s.is_char_boundary(cut) {
        cut -= 1;
    }
    // Avoid ending the piece or starting the next with a space.
    let bytes = s.as_bytes();
    let mut tries = 0;
    while cut > 1 && tries < 20 && (bytes[cut - 1] == b' ' || bytes.get(cut) == Some(&b' ')) {
        cut -= 1;
        while cut > 0 && !s.is_char_boundary(cut) {
            cut -= 1;
        }
        tries += 1;
    }
    cut.max(1)
}

/// `text` above writes CONT/CONC at the same level as the tag; GEDCOM wants them one
/// deeper. This wrapper writes correctly and is what the exporter uses.
fn text_block(w: &mut Writer, level: usize, tag: &str, value: &str) {
    let value = value.trim_end();
    if value.is_empty() {
        return;
    }
    let escaped = value.replace('@', "@@");
    let mut first_line = true;
    for line in escaped.split('\n') {
        let line = line.trim_end_matches('\r');
        let mut rest = line;
        let mut first_piece = true;
        loop {
            let cut = split_point(rest);
            let (piece, tail) = rest.split_at(cut);
            if first_line && first_piece {
                w.raw(level, tag, piece);
            } else if first_piece {
                w.raw(level + 1, "CONT", piece);
            } else {
                w.raw(level + 1, "CONC", piece);
            }
            first_piece = false;
            if tail.is_empty() {
                break;
            }
            rest = tail;
        }
        first_line = false;
    }
}

const MONTHS: [&str; 12] = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];

fn fmt_sort(sort: i64) -> String {
    let year = sort / 10_000;
    let month = ((sort / 100) % 100) as usize;
    let day = sort % 100;
    let m = if (1..=12).contains(&month) { Some(MONTHS[month - 1]) } else { None };
    match (m, day) {
        (Some(m), d) if d > 0 => format!("{d} {m} {year}"),
        (Some(m), _) => format!("{m} {year}"),
        _ => year.to_string(),
    }
}

/// A date in GEDCOM form: "12 MAR 1890", "ABT 1890", "BET 1910 AND 1920". Text we never
/// understood goes out in parentheses, which is GEDCOM's "date phrase".
pub fn ged_date(d: &ParsedDate) -> String {
    let Some(sort) = d.sort else {
        return if d.text.trim().is_empty() { String::new() } else { format!("({})", d.text.trim()) };
    };
    let base = fmt_sort(sort);
    match d.qualifier {
        DateQualifier::Exact => base,
        DateQualifier::About => format!("ABT {base}"),
        DateQualifier::Before => format!("BEF {base}"),
        DateQualifier::After => format!("AFT {base}"),
        DateQualifier::Estimated => format!("EST {base}"),
        DateQualifier::Between => match d.sort_end {
            Some(end) => format!("BET {base} AND {}", fmt_sort(end)),
            None => format!("ABT {base}"),
        },
        DateQualifier::Unknown => format!("({})", d.text.trim()),
    }
}

/// Tag plus whether the fact's description is the tag's value (attributes) or a note (events).
fn person_tag(kind: &str) -> (&'static str, bool, Option<&'static str>) {
    match kind {
        "birth" => ("BIRT", false, None),
        "christening" => ("CHR", false, None),
        "death" => ("DEAT", false, None),
        "burial" => ("BURI", false, None),
        "occupation" => ("OCCU", true, None),
        "residence" => ("RESI", true, None),
        "education" => ("EDUC", true, None),
        "military" => ("EVEN", true, Some("Military service")),
        "immigration" => ("IMMI", false, None),
        _ => ("EVEN", true, None),
    }
}

fn family_tag(kind: &str) -> (&'static str, bool, Option<&'static str>) {
    match kind {
        "marriage" => ("MARR", false, None),
        "engagement" => ("ENGA", false, None),
        "divorce" => ("DIV", false, None),
        "separation" => ("EVEN", true, Some("Separation")),
        _ => ("EVEN", true, None),
    }
}

struct Exporter<'a> {
    conn: &'a Connection,
    w: Writer,
    report: ExportReport,
    include_photos: bool,
    media_dir: Option<PathBuf>,
    media_rel: String,
    /// media id -> relative file path already written
    written: HashMap<i64, String>,
    repos: Vec<String>,
}

fn build(conn: &Connection, path: &Path, include_photos: bool) -> AppResult<(String, ExportReport)> {
    let stem = path.file_stem().map(|s| s.to_string_lossy().to_string()).unwrap_or_else(|| "family".into());
    let media_rel = format!("{stem} media");
    let media_dir = path.parent().map(|p| p.join(&media_rel));
    let mut ex = Exporter {
        conn,
        w: Writer::new(),
        report: ExportReport { path: path.to_string_lossy().to_string(), ..Default::default() },
        include_photos,
        media_dir,
        media_rel,
        written: HashMap::new(),
        repos: Vec::new(),
    };
    ex.head(path);
    ex.people()?;
    ex.families()?;
    ex.sources()?;
    ex.w.raw(0, "TRLR", "");
    if ex.report.photos > 0 {
        ex.report.media_folder = ex.media_dir.as_ref().map(|d| d.to_string_lossy().to_string());
    }
    Ok((ex.w.out, ex.report))
}

impl Exporter<'_> {
    fn head(&mut self, path: &Path) {
        let w = &mut self.w;
        w.raw(0, "HEAD", "");
        w.raw(1, "SOUR", "FAMILYTREE");
        w.raw(2, "NAME", "Family Tree");
        w.raw(2, "VERS", env!("CARGO_PKG_VERSION"));
        w.raw(1, "DEST", "ANY");
        w.raw(1, "DATE", &chrono::Local::now().format("%-d %b %Y").to_string().to_uppercase());
        w.raw(1, "FILE", &path.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default());
        w.raw(1, "SUBM", "@SUBM@");
        w.raw(1, "GEDC", "");
        w.raw(2, "VERS", "5.5.1");
        w.raw(2, "FORM", "LINEAGE-LINKED");
        w.raw(1, "CHAR", "UTF-8");
        w.record("SUBM", "SUBM");
        w.raw(1, "NAME", "Family Tree");
    }

    fn people(&mut self) -> AppResult<()> {
        let mut stmt = self.conn.prepare(
            "SELECT id, given_names, surname, maiden_name, nickname, sex, notes, research_notes, profile_media_id, title
             FROM person WHERE deleted_at IS NULL ORDER BY id",
        )?;
        let rows: Vec<(i64, String, String, String, String, String, String, String, Option<i64>, String)> = stmt
            .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?, r.get(6)?, r.get(7)?, r.get(8)?, r.get(9)?)))?
            .collect::<Result<_, _>>()?;
        for (id, given, surname, maiden, nick, sex, notes, research, profile, title) in rows {
            self.w.record(&format!("I{id}"), "INDI");
            let name_line = format!("{} /{}/", given.trim(), surname.trim()).trim().to_string();
            self.w.raw(1, "NAME", &name_line.replace('@', "@@"));
            if !title.trim().is_empty() { self.w.raw(2, "NPFX", title.trim()); }
            if !given.trim().is_empty() { self.w.raw(2, "GIVN", given.trim()); }
            if !surname.trim().is_empty() { self.w.raw(2, "SURN", surname.trim()); }
            if !nick.trim().is_empty() { self.w.raw(2, "NICK", nick.trim()); }
            if !maiden.trim().is_empty() && maiden.trim() != surname.trim() {
                self.w.raw(1, "NAME", &format!("{} /{}/", given.trim(), maiden.trim()).trim().to_string());
                self.w.raw(2, "TYPE", "birth");
            }
            self.w.raw(1, "SEX", match sex.as_str() { "male" => "M", "female" => "F", _ => "U" });
            for e in events::list(self.conn, "person", id)? {
                self.event(&e, person_tag(&e.kind))?;
            }
            // Families: as a child (with how), then as a partner.
            let mut famc = self.conn.prepare(
                "SELECT fc.family_id, fc.relationship FROM family_child fc JOIN family f ON f.id = fc.family_id
                 WHERE fc.person_id = ?1 AND f.deleted_at IS NULL ORDER BY fc.family_id",
            )?;
            let famcs: Vec<(i64, String)> = famc.query_map([id], |r| Ok((r.get(0)?, r.get(1)?)))?.collect::<Result<_, _>>()?;
            for (fid, rel) in famcs {
                self.w.raw(1, "FAMC", &format!("@F{fid}@"));
                if rel != "biological" {
                    self.w.raw(2, "PEDI", &rel);
                }
            }
            let mut fams = self.conn.prepare(
                "SELECT id FROM family WHERE (partner1_id = ?1 OR partner2_id = ?1) AND deleted_at IS NULL ORDER BY id",
            )?;
            let famss: Vec<i64> = fams.query_map([id], |r| r.get(0))?.collect::<Result<_, _>>()?;
            for fid in famss {
                self.w.raw(1, "FAMS", &format!("@F{fid}@"));
            }
            self.photos_for("person", id, profile)?;
            if !notes.trim().is_empty() {
                text_block(&mut self.w, 1, "NOTE", &notes);
                self.report.notes += 1;
            }
            if !research.trim().is_empty() {
                text_block(&mut self.w, 1, "_RESEARCH", &research);
            }
            for l in crate::db::links::list_for(self.conn, id)? {
                self.w.raw(1, "_LINK", &l.url);
                if !l.label.trim().is_empty() {
                    self.w.raw(2, "_LABEL", l.label.trim());
                }
                self.report.links += 1;
            }
            for c in sources::for_owner(self.conn, "person", id)? {
                self.citation(1, &c);
            }
            self.report.people += 1;
        }
        Ok(())
    }

    fn families(&mut self) -> AppResult<()> {
        let mut stmt = self.conn.prepare("SELECT id, partner1_id, partner2_id, notes FROM family WHERE deleted_at IS NULL ORDER BY id")?;
        let rows: Vec<(i64, Option<i64>, Option<i64>, String)> =
            stmt.query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)))?.collect::<Result<_, _>>()?;
        for (id, p1, p2, notes) in rows {
            self.w.record(&format!("F{id}"), "FAM");
            // HUSB is the male partner when there is one; otherwise partner 1.
            let sex_of = |pid: Option<i64>| -> AppResult<String> {
                match pid {
                    Some(pid) => Ok(self
                        .conn
                        .query_row("SELECT sex FROM person WHERE id = ?1 AND deleted_at IS NULL", [pid], |r| r.get(0))
                        .unwrap_or_else(|_| "gone".to_string())),
                    None => Ok("none".into()),
                }
            };
            let (s1, s2) = (sex_of(p1)?, sex_of(p2)?);
            let live = |pid: Option<i64>, s: &str| if s == "gone" || s == "none" { None } else { pid };
            let (p1, p2) = (live(p1, &s1), live(p2, &s2));
            let (husb, wife) = if s2 == "male" && s1 != "male" { (p2, p1) } else { (p1, p2) };
            if let Some(h) = husb { self.w.raw(1, "HUSB", &format!("@I{h}@")); }
            if let Some(wf) = wife { self.w.raw(1, "WIFE", &format!("@I{wf}@")); }
            let mut ch = self.conn.prepare(
                "SELECT fc.person_id FROM family_child fc JOIN person p ON p.id = fc.person_id AND p.deleted_at IS NULL
                 WHERE fc.family_id = ?1 ORDER BY fc.sort_order, fc.person_id",
            )?;
            let kids: Vec<i64> = ch.query_map([id], |r| r.get(0))?.collect::<Result<_, _>>()?;
            for k in kids {
                self.w.raw(1, "CHIL", &format!("@I{k}@"));
            }
            for e in events::list(self.conn, "family", id)? {
                self.event(&e, family_tag(&e.kind))?;
            }
            self.photos_for("family", id, None)?;
            if !notes.trim().is_empty() {
                text_block(&mut self.w, 1, "NOTE", &notes);
                self.report.notes += 1;
            }
            for c in sources::for_owner(self.conn, "family", id)? {
                self.citation(1, &c);
            }
            self.report.families += 1;
        }
        Ok(())
    }

    fn event(&mut self, e: &Event, (tag, value_is_desc, fixed_type): (&str, bool, Option<&str>)) -> AppResult<()> {
        let desc = e.description.trim();
        let value = if value_is_desc && tag != "EVEN" { desc } else { "" };
        self.w.raw(1, tag, &value.replace('@', "@@"));
        if tag == "EVEN" {
            let t = fixed_type.map(str::to_string).unwrap_or_else(|| if e.label.trim().is_empty() { "Event".into() } else { e.label.trim().into() });
            self.w.raw(2, "TYPE", &t);
            if !desc.is_empty() {
                // EVEN takes its description as the value in 5.5.1; write it there.
                let last = self.w.out.rfind(&format!("1 EVEN\r\n2 TYPE {t}\r\n"));
                if let Some(pos) = last {
                    self.w.out.replace_range(pos..pos + 6, &format!("1 EVEN {}", desc.replace('@', "@@")));
                }
            }
        }
        let d = parse_date(&e.date_text);
        let gd = ged_date(&d);
        if !gd.is_empty() {
            self.w.raw(2, "DATE", &gd);
        }
        if !e.place.trim().is_empty() {
            self.w.raw(2, "PLAC", &e.place.trim().replace('@', "@@"));
        }
        let mut notes = e.notes.trim().to_string();
        if !value_is_desc && !desc.is_empty() {
            notes = if notes.is_empty() { desc.to_string() } else { format!("{desc}\n\n{notes}") };
        }
        if !notes.is_empty() {
            text_block(&mut self.w, 2, "NOTE", &notes);
            self.report.notes += 1;
        }
        self.photos_for_level(2, "event", e.id, None)?;
        for c in sources::for_owner(self.conn, "event", e.id)? {
            self.citation(2, &c);
        }
        self.report.events += 1;
        Ok(())
    }

    fn citation(&mut self, level: usize, c: &Citation) {
        self.w.raw(level, "SOUR", &format!("@S{}@", c.source_id));
        if !c.page.trim().is_empty() {
            text_block(&mut self.w, level + 1, "PAGE", c.page.trim());
        }
        if let Some(q) = c.quality {
            self.w.raw(level + 1, "QUAY", &q.to_string());
        }
        if !c.quote.trim().is_empty() || !c.date_text.trim().is_empty() {
            self.w.raw(level + 1, "DATA", "");
            let d = ged_date(&parse_date(&c.date_text));
            if !d.is_empty() {
                self.w.raw(level + 2, "DATE", &d);
            }
            if !c.quote.trim().is_empty() {
                text_block(&mut self.w, level + 2, "TEXT", c.quote.trim());
            }
        }
        if !c.notes.trim().is_empty() {
            text_block(&mut self.w, level + 1, "NOTE", c.notes.trim());
        }
        self.report.citations += 1;
    }

    fn photos_for(&mut self, owner_type: &str, owner_id: i64, profile: Option<i64>) -> AppResult<()> {
        self.photos_for_level(1, owner_type, owner_id, profile)
    }

    fn photos_for_level(&mut self, level: usize, owner_type: &str, owner_id: i64, profile: Option<i64>) -> AppResult<()> {
        if !self.include_photos {
            return Ok(());
        }
        let Some(dir) = self.media_dir.clone() else { return Ok(()) };
        let mut items = media::list_for(self.conn, owner_type, owner_id)?;
        // Profile photo first, so programs that take the first picture get the right one.
        if let Some(p) = profile {
            items.sort_by_key(|m| if m.id == p { 0 } else { 1 });
        }
        for m in items {
            let rel = match self.written.get(&m.id) {
                Some(r) => r.clone(),
                None => {
                    let (bytes, mime) = media::bytes(self.conn, m.id, false)?;
                    let ext = match mime.as_str() {
                        "image/png" => "png",
                        "image/gif" => "gif",
                        "image/webp" => "webp",
                        _ => "jpg",
                    };
                    std::fs::create_dir_all(&dir)?;
                    let name = format!("{}.{ext}", m.id);
                    std::fs::write(dir.join(&name), bytes)?;
                    let rel = format!("{}/{}", self.media_rel, name);
                    self.written.insert(m.id, rel.clone());
                    self.report.photos += 1;
                    rel
                }
            };
            self.w.raw(level, "OBJE", "");
            self.w.raw(level + 1, "FILE", &rel);
            self.w.raw(level + 2, "FORM", rel.rsplit('.').next().unwrap_or("jpg"));
            if !m.caption.trim().is_empty() {
                text_block(&mut self.w, level + 2, "TITL", m.caption.trim());
            }
            let d = ged_date(&parse_date(&m.date_text));
            if !d.is_empty() {
                self.w.raw(level + 1, "_DATE", &d);
            }
            if profile == Some(m.id) {
                self.w.raw(level + 1, "_PRIM", "Y");
            }
        }
        Ok(())
    }

    fn sources(&mut self) -> AppResult<()> {
        let all = sources::list(self.conn, "")?;
        for s in &all {
            self.w.record(&format!("S{}", s.id), "SOUR");
            text_block(&mut self.w, 1, "TITL", &s.title);
            text_block(&mut self.w, 1, "AUTH", &s.author);
            text_block(&mut self.w, 1, "PUBL", &s.publication);
            if !s.repository.trim().is_empty() {
                let idx = match self.repos.iter().position(|r| r == s.repository.trim()) {
                    Some(i) => i,
                    None => {
                        self.repos.push(s.repository.trim().to_string());
                        self.repos.len() - 1
                    }
                };
                self.w.raw(1, "REPO", &format!("@R{}@", idx + 1));
            }
            text_block(&mut self.w, 1, "NOTE", &s.notes);
            self.report.sources += 1;
        }
        for (i, name) in self.repos.clone().iter().enumerate() {
            self.w.record(&format!("R{}", i + 1), "REPO");
            text_block(&mut self.w, 1, "NAME", name);
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::{people, test_db};
    use crate::gedcom::{import_text, ImportControl, ImportProgress};
    use std::sync::atomic::AtomicBool;

    fn silent() -> ImportControl<'static> {
        fn noop(_: ImportProgress) {}
        static F: AtomicBool = AtomicBool::new(false);
        static G: AtomicBool = AtomicBool::new(false);
        ImportControl { progress: &noop, cancel: &F, skip_photos: &G }
    }

    #[test]
    fn dates_go_out_in_gedcom_form() {
        assert_eq!(ged_date(&parse_date("12 Mar 1890")), "12 MAR 1890");
        assert_eq!(ged_date(&parse_date("Mar 1890")), "MAR 1890");
        assert_eq!(ged_date(&parse_date("about 1890")), "ABT 1890");
        assert_eq!(ged_date(&parse_date("before 1890")), "BEF 1890");
        assert_eq!(ged_date(&parse_date("between 1910 and 1920")), "BET 1910 AND 1920");
        assert_eq!(ged_date(&parse_date("sometime in spring")), "(sometime in spring)");
        assert_eq!(ged_date(&parse_date("")), "");
    }

    #[test]
    fn long_text_is_split_with_conc_and_cont() {
        let mut w = Writer::new();
        let long = "a".repeat(450);
        text_block(&mut w, 1, "NOTE", &format!("{long}\nsecond line with an @ sign"));
        let lines: Vec<&str> = w.out.lines().collect();
        assert!(lines[0].starts_with("1 NOTE a"));
        assert_eq!(lines[1].len(), "2 CONC ".len() + 200);
        assert!(lines[2].starts_with("2 CONC "));
        assert_eq!(lines[3], "2 CONT second line with an @@ sign");
        assert!(lines.iter().all(|l| l.len() <= 255));
    }

    #[test]
    fn round_trip_keeps_people_facts_notes_sources_and_photos() {
        let dir = std::env::temp_dir().join(format!("ftree-export-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("john.png"), crate::media::test_png(300, 200)).unwrap();

        let ged = "0 HEAD\n1 CHAR UTF-8\n\
0 @I1@ INDI\n1 NAME John Henry /Smith/\n2 NICK Jack\n2 NPFX Capt\n1 SEX M\n1 _FGRAVE 777\n1 BIRT\n2 DATE 12 MAR 1890\n2 PLAC Boston, MA\n2 SOUR @S1@\n3 PAGE sheet 4\n3 QUAY 3\n3 DATA\n4 TEXT John, age 10\n1 DEAT\n2 DATE ABT 1960\n1 OCCU Carpenter\n2 DATE BET 1910 AND 1920\n1 EVEN Gold watch\n2 TYPE Retirement\n2 DATE 1955\n1 NOTE He built boats.\n2 CONT Loved the sea.\n1 _RESEARCH Find the 1920 census\n1 OBJE\n2 FILE john.png\n2 TITL Young John\n2 _DATE 1900\n1 FAMS @F1@\n\
0 @I2@ INDI\n1 NAME Mary /Jones/\n2 TYPE maiden\n1 NAME Mary /Smith/\n1 SEX F\n1 BIRT\n2 DATE 1892\n1 FAMS @F1@\n\
0 @I3@ INDI\n1 NAME Anne /Smith/\n1 SEX F\n1 BIRT\n2 DATE 3 JUN 1915\n1 FAMC @F1@\n2 PEDI adopted\n\
0 @F1@ FAM\n1 HUSB @I1@\n1 WIFE @I2@\n1 CHIL @I3@\n1 MARR\n2 DATE 5 MAY 1912\n2 PLAC Salem, MA\n2 SOUR @S1@\n1 NOTE Married in the rain\n\
0 @S1@ SOUR\n1 TITL Census 1900\n1 AUTH US Government\n1 REPO @R1@\n0 @R1@ REPO\n1 NAME National Archives\n0 TRLR\n";
        let a = test_db();
        let r1 = import_text(&a, ged, Some(&dir), None, &silent()).unwrap();
        assert_eq!(r1.photos_added, 1);

        let out = dir.join("out").join("Our Family.ged");
        let report = export(&a, &out, true).unwrap();
        assert_eq!((report.people, report.families, report.sources, report.citations, report.photos), (3, 1, 1, 2, 1));
        assert!(out.exists());
        let media_files: Vec<_> = std::fs::read_dir(dir.join("out").join("Our Family media")).unwrap().map(|e| e.unwrap().file_name().to_string_lossy().to_string()).collect();
        assert_eq!(media_files.len(), 1);
        assert!(media_files[0].starts_with("1."), "{media_files:?}");
        let text = std::fs::read(&out).unwrap();
        assert_eq!(&text[..3], &[0xEF, 0xBB, 0xBF]);
        let text = String::from_utf8_lossy(&text[3..]).to_string();
        assert!(text.contains("1 NAME John Henry /Smith/\r\n"));
        assert!(text.contains("2 DATE BET 1910 AND 1920"));
        assert!(text.contains("1 EVEN Gold watch\r\n2 TYPE Retirement"));
        assert!(text.contains("2 FILE Our Family media/1."));
        assert!(text.contains("3 TITL Young John"));
        assert!(text.contains("0 TRLR"));

        // Read it back into a fresh tree and compare what matters.
        let b = test_db();
        let r2 = import_text(&b, &text, Some(&dir.join("out")), None, &silent()).unwrap();
        assert_eq!((r2.people, r2.families, r2.sources, r2.citations, r2.photos_added, r2.photos_missing), (3, 1, 1, 2, 1, 0));
        let john = people::list(&b.conn, "John").unwrap().remove(0);
        let jp = people::get(&b.conn, john.id).unwrap();
        assert_eq!(jp.nickname, "Jack");
        assert_eq!(jp.notes, "He built boats.\nLoved the sea.");
        assert_eq!(jp.research_notes, "Find the 1920 census");
        assert_eq!(jp.title, "Capt");
        assert!(text.contains("1 _LINK https://www.findagrave.com/memorial/777\r\n2 _LABEL Find a Grave"));
        let links = crate::db::links::list_for(&b.conn, john.id).unwrap();
        assert_eq!((links.len(), links[0].kind.as_str(), links[0].label.as_str()), (1, "findagrave", "Find a Grave"));
        assert!(!jp.is_living);
        let ev = events::list(&b.conn, "person", john.id).unwrap();
        let birth = ev.iter().find(|e| e.kind == "birth").unwrap();
        assert_eq!((birth.date_display.as_str(), birth.place.as_str()), ("12 Mar 1890", "Boston, MA"));
        let occ = ev.iter().find(|e| e.kind == "occupation").unwrap();
        assert_eq!((occ.description.as_str(), occ.date_display.as_str()), ("Carpenter", "between 1910 and 1920"));
        let retire = ev.iter().find(|e| e.kind == "custom").unwrap();
        assert_eq!((retire.label.as_str(), retire.description.as_str()), ("Retirement", "Gold watch"));
        let cites = sources::for_person(&b.conn, john.id).unwrap();
        assert_eq!(cites.len(), 2, "birth citation and the marriage citation");
        let bc = cites.iter().find(|c| c.owner_id == birth.id).unwrap();
        assert_eq!((bc.page.as_str(), bc.quality, bc.quote.as_str(), bc.source_title.as_str()), ("sheet 4", Some(3), "John, age 10", "Census 1900"));
        let src = sources::list(&b.conn, "").unwrap().remove(0);
        assert_eq!((src.author.as_str(), src.repository.as_str()), ("US Government", "National Archives"));
        let photos = media::list_for(&b.conn, "person", john.id).unwrap();
        assert_eq!(photos.len(), 1);
        assert_eq!((photos[0].caption.as_str(), photos[0].date_text.as_str()), ("Young John", "1900"));
        let mary = people::list(&b.conn, "Mary").unwrap().remove(0);
        assert_eq!(people::get(&b.conn, mary.id).unwrap().maiden_name, "Jones");
        let anne = people::list(&b.conn, "Anne").unwrap().remove(0);
        let fams = crate::db::families::for_child(&b.conn, anne.id).unwrap();
        assert_eq!(fams[0].children[0].relationship, "adopted");
        assert_eq!(fams[0].events[0].place, "Salem, MA");
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
