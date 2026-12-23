//! Forward-only migrations. Each entry is one schema version; `PRAGMA user_version`
//! records which have run. Never edit an entry that has shipped; add a new one.

pub const MIGRATIONS: &[&str] = &[
    // v1: initial schema
    r#"
    CREATE TABLE schema_meta (
        version      INTEGER NOT NULL,
        app_version  TEXT    NOT NULL,
        migrated_at  TEXT    NOT NULL
    );

    CREATE TABLE media (
        id              INTEGER PRIMARY KEY,
        kind            TEXT NOT NULL DEFAULT 'photo',
        original        BLOB NOT NULL,
        thumbnail       BLOB NOT NULL,
        mime            TEXT NOT NULL,
        width           INTEGER NOT NULL,
        height          INTEGER NOT NULL,
        caption         TEXT NOT NULL DEFAULT '',
        date_text       TEXT NOT NULL DEFAULT '',
        date_qualifier  TEXT NOT NULL DEFAULT 'unknown',
        date_sort       INTEGER,
        created_at      TEXT NOT NULL
    );

    CREATE TABLE person (
        id                INTEGER PRIMARY KEY,
        given_names       TEXT NOT NULL DEFAULT '',
        surname           TEXT NOT NULL DEFAULT '',
        maiden_name       TEXT NOT NULL DEFAULT '',
        nickname          TEXT NOT NULL DEFAULT '',
        sex               TEXT NOT NULL DEFAULT 'unknown' CHECK (sex IN ('male','female','unknown')),
        is_living         INTEGER NOT NULL DEFAULT 1,
        profile_media_id  INTEGER REFERENCES media(id) ON DELETE SET NULL,
        notes             TEXT NOT NULL DEFAULT '',
        created_at        TEXT NOT NULL,
        updated_at        TEXT NOT NULL,
        deleted_at        TEXT
    );
    CREATE INDEX idx_person_name ON person(surname, given_names);

    CREATE TABLE family (
        id           INTEGER PRIMARY KEY,
        partner1_id  INTEGER REFERENCES person(id),
        partner2_id  INTEGER REFERENCES person(id),
        notes        TEXT NOT NULL DEFAULT '',
        created_at   TEXT NOT NULL,
        updated_at   TEXT NOT NULL,
        deleted_at   TEXT
    );
    CREATE INDEX idx_family_p1 ON family(partner1_id);
    CREATE INDEX idx_family_p2 ON family(partner2_id);

    CREATE TABLE family_child (
        family_id     INTEGER NOT NULL REFERENCES family(id) ON DELETE CASCADE,
        person_id     INTEGER NOT NULL REFERENCES person(id) ON DELETE CASCADE,
        sort_order    INTEGER NOT NULL DEFAULT 0,
        relationship  TEXT NOT NULL DEFAULT 'biological'
                      CHECK (relationship IN ('biological','adopted','step','foster')),
        PRIMARY KEY (family_id, person_id)
    );
    CREATE INDEX idx_family_child_person ON family_child(person_id);

    CREATE TABLE event (
        id              INTEGER PRIMARY KEY,
        owner_type      TEXT NOT NULL CHECK (owner_type IN ('person','family')),
        owner_id        INTEGER NOT NULL,
        kind            TEXT NOT NULL,
        label           TEXT NOT NULL DEFAULT '',
        date_text       TEXT NOT NULL DEFAULT '',
        date_qualifier  TEXT NOT NULL DEFAULT 'unknown',
        date_sort       INTEGER,
        date_sort_end   INTEGER,
        place           TEXT NOT NULL DEFAULT '',
        description     TEXT NOT NULL DEFAULT '',
        notes           TEXT NOT NULL DEFAULT '',
        sort_order      INTEGER NOT NULL DEFAULT 0,
        created_at      TEXT NOT NULL,
        updated_at      TEXT NOT NULL
    );
    CREATE INDEX idx_event_owner ON event(owner_type, owner_id);

    CREATE TABLE media_link (
        media_id    INTEGER NOT NULL REFERENCES media(id) ON DELETE CASCADE,
        owner_type  TEXT NOT NULL CHECK (owner_type IN ('person','family','event')),
        owner_id    INTEGER NOT NULL,
        sort_order  INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (media_id, owner_type, owner_id)
    );
    CREATE INDEX idx_media_link_owner ON media_link(owner_type, owner_id);

    CREATE TABLE source (
        id           INTEGER PRIMARY KEY,
        title        TEXT NOT NULL,
        author       TEXT NOT NULL DEFAULT '',
        publication  TEXT NOT NULL DEFAULT '',
        repository   TEXT NOT NULL DEFAULT '',
        notes        TEXT NOT NULL DEFAULT '',
        created_at   TEXT NOT NULL,
        updated_at   TEXT NOT NULL
    );

    CREATE TABLE citation (
        id          INTEGER PRIMARY KEY,
        source_id   INTEGER NOT NULL REFERENCES source(id) ON DELETE CASCADE,
        owner_type  TEXT NOT NULL CHECK (owner_type IN ('person','family','event')),
        owner_id    INTEGER NOT NULL,
        page        TEXT NOT NULL DEFAULT '',
        quality     INTEGER,
        notes       TEXT NOT NULL DEFAULT '',
        created_at  TEXT NOT NULL
    );

    CREATE TABLE setting (
        key    TEXT PRIMARY KEY,
        value  TEXT NOT NULL
    );
    "#,
    // v2: photos can be removed with undo
    r#"
    ALTER TABLE media ADD COLUMN deleted_at TEXT;
    "#,
    // v3: research list ("to find out"): per-person dismissed gaps and research notes
    r#"
    CREATE TABLE research_dismissal (
        person_id   INTEGER NOT NULL REFERENCES person(id) ON DELETE CASCADE,
        gap_key     TEXT    NOT NULL,
        note        TEXT    NOT NULL DEFAULT '',
        created_at  TEXT    NOT NULL,
        PRIMARY KEY (person_id, gap_key)
    );
    ALTER TABLE person ADD COLUMN research_notes TEXT NOT NULL DEFAULT '';
    "#,
    // v4: photos an import could not find, so they can be looked for again later
    r#"
    CREATE TABLE missing_photo (
        id          INTEGER PRIMARY KEY,
        person_id   INTEGER NOT NULL REFERENCES person(id) ON DELETE CASCADE,
        file        TEXT    NOT NULL,
        is_primary  INTEGER NOT NULL DEFAULT 0,
        reason      TEXT    NOT NULL DEFAULT '',
        created_at  TEXT    NOT NULL,
        resolved_at TEXT
    );
    CREATE INDEX idx_missing_photo_open ON missing_photo(resolved_at) WHERE resolved_at IS NULL;
    "#,
    // v5: fingerprint of the source file so the same picture is stored once
    r#"
    ALTER TABLE media ADD COLUMN content_hash TEXT;
    CREATE INDEX idx_media_hash ON media(content_hash);
    "#,
    // v6: citations keep what the source said and the date of the record
    r#"
    ALTER TABLE citation ADD COLUMN quote TEXT NOT NULL DEFAULT '';
    ALTER TABLE citation ADD COLUMN date_text TEXT NOT NULL DEFAULT '';
    CREATE INDEX idx_citation_owner ON citation(owner_type, owner_id);
    CREATE INDEX idx_citation_source ON citation(source_id);
    "#,
    // v7: a title before the name (Dr, Rev, Capt) and web links (Find a Grave, FamilySearch)
    r#"
    ALTER TABLE person ADD COLUMN title TEXT NOT NULL DEFAULT '';
    CREATE TABLE person_link (
        id          INTEGER PRIMARY KEY,
        person_id   INTEGER NOT NULL REFERENCES person(id) ON DELETE CASCADE,
        kind        TEXT NOT NULL DEFAULT 'web',
        label       TEXT NOT NULL DEFAULT '',
        url         TEXT NOT NULL,
        created_at  TEXT NOT NULL
    );
    CREATE INDEX idx_person_link ON person_link(person_id);
    "#,
];

pub const CURRENT_VERSION: i32 = MIGRATIONS.len() as i32;

/// Marks a file as ours (SQLite `application_id`). "FTRE" in ASCII.
pub const APPLICATION_ID: i32 = 0x4654_5245;
