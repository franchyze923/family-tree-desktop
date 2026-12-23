use serde::{Deserialize, Serialize};

use crate::dates::DateQualifier;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Person {
    pub id: i64,
    /// Goes before the name: Dr, Rev, Capt, Sir.
    pub title: String,
    pub given_names: String,
    pub surname: String,
    pub maiden_name: String,
    pub nickname: String,
    pub sex: String,
    pub is_living: bool,
    pub profile_media_id: Option<i64>,
    pub notes: String,
    pub research_notes: String,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PersonInput {
    pub given_names: String,
    pub surname: String,
    #[serde(default)]
    pub title: String,
    #[serde(default)]
    pub maiden_name: String,
    #[serde(default)]
    pub nickname: String,
    #[serde(default = "default_sex")]
    pub sex: String,
    #[serde(default = "default_true")]
    pub is_living: bool,
    #[serde(default)]
    pub notes: String,
}

fn default_sex() -> String {
    "unknown".into()
}
fn default_true() -> bool {
    true
}

impl Default for PersonInput {
    fn default() -> Self {
        PersonInput {
            given_names: String::new(),
            surname: String::new(),
            title: String::new(),
            maiden_name: String::new(),
            nickname: String::new(),
            sex: default_sex(),
            is_living: true,
            notes: String::new(),
        }
    }
}

/// One row in a people list or a chart box.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PersonSummary {
    pub id: i64,
    pub given_names: String,
    pub surname: String,
    pub sex: String,
    pub is_living: bool,
    pub profile_media_id: Option<i64>,
    pub birth_display: String,
    pub birth_sort: Option<i64>,
    pub death_display: String,
    pub death_sort: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Event {
    pub id: i64,
    pub owner_type: String,
    pub owner_id: i64,
    pub kind: String,
    pub label: String,
    pub date_text: String,
    pub date_qualifier: DateQualifier,
    pub date_sort: Option<i64>,
    pub date_sort_end: Option<i64>,
    pub date_display: String,
    pub place: String,
    pub description: String,
    pub notes: String,
    pub sort_order: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct EventInput {
    pub kind: String,
    #[serde(default)]
    pub label: String,
    #[serde(default)]
    pub date_text: String,
    #[serde(default)]
    pub place: String,
    #[serde(default)]
    pub description: String,
    #[serde(default)]
    pub notes: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FamilyChild {
    pub person: PersonSummary,
    pub relationship: String,
    pub sort_order: i64,
}

/// A union plus everyone in it, ready for display.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Family {
    pub id: i64,
    pub partner1: Option<PersonSummary>,
    pub partner2: Option<PersonSummary>,
    pub children: Vec<FamilyChild>,
    pub events: Vec<Event>,
    pub notes: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PersonDetail {
    pub person: Person,
    pub events: Vec<Event>,
    /// Families in which this person is a child.
    pub parent_families: Vec<Family>,
    /// Families in which this person is a partner.
    pub families: Vec<Family>,
    pub research: PersonResearch,
    /// Photos an import referenced for this person that have not been found yet.
    pub missing_photos: Vec<crate::db::missing_photos::MissingPhoto>,
    /// Where the facts on this page came from: citations for the person, their facts and their marriages.
    #[serde(default)]
    pub citations: Vec<crate::db::sources::Citation>,
    /// Web pages about this person: Find a Grave, FamilySearch, anything else.
    #[serde(default)]
    pub links: Vec<crate::db::links::Link>,
}

// ---------- research ("to find out") ----------

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Gap {
    pub person_id: i64,
    /// e.g. "burial_place", "father", "marriage_date:12"
    pub key: String,
    /// e.g. "burial_place"
    pub item: String,
    pub label: String,
    pub family_id: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Dismissal {
    pub key: String,
    pub label: String,
    pub note: String,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PersonResearch {
    pub gaps: Vec<Gap>,
    pub dismissed: Vec<Dismissal>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ResearchRow {
    pub person: PersonSummary,
    pub birth_place: String,
    pub death_place: String,
    pub gaps: Vec<Gap>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ResearchReport {
    pub rows: Vec<ResearchRow>,
    pub total: usize,
    /// Items switched on for this tree.
    pub enabled: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TreeInfo {
    pub path: String,
    pub name: String,
    pub people_count: i64,
    /// Chosen with "Make home person"; stored in the tree file so it travels with it.
    pub home_person: Option<i64>,
    /// Who the family view opens on when the tree is opened.
    pub start_person: Option<i64>,
}

// ---------- photos ----------

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MediaInfo {
    pub id: i64,
    pub caption: String,
    pub date_text: String,
    pub date_display: String,
    pub width: i64,
    pub height: i64,
    pub mime: String,
    pub created_at: String,
}

// ---------- chart graph ----------

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GraphChild {
    pub person_id: i64,
    pub relationship: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GraphFamily {
    pub id: i64,
    pub partner1_id: Option<i64>,
    pub partner2_id: Option<i64>,
    pub children: Vec<GraphChild>,
    pub marriage_display: String,
}

/// Everyone and every union, for drawing charts in the UI.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TreeGraph {
    pub people: Vec<PersonSummary>,
    pub families: Vec<GraphFamily>,
}
