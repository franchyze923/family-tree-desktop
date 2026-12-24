// Typed client for every Rust command. Argument names are camelCase on the JS side
// (Tauri converts them); struct fields inside stay snake_case.
import { invoke } from "@tauri-apps/api/core";

export type Sex = "male" | "female" | "unknown";
export type DateQualifier = "exact" | "about" | "before" | "after" | "between" | "estimated" | "unknown";

export interface AppSettings {
  recent_files: string[];
  last_opened: string | null;
  text_zoom: number;
  check_updates: boolean;
  skip_version: string;
}
export interface AppInfo { version: string; releases_page: string }
export interface UpdateInfo { current: string; latest: string; page_url: string; download_url: string; notes: string; published: string }

export interface RecentTree {
  path: string;
  name: string;
  people_count: number | null;
  modified_secs: number | null;
  exists: boolean;
}

export interface TreeInfo {
  path: string;
  name: string;
  people_count: number;
  /** Chosen with "Make home person"; the tree opens on them. */
  home_person: number | null;
  /** Who the family view opens on: home person, else last viewed, else someone with a family. */
  start_person: number | null;
}

export interface PersonSummary {
  id: number;
  given_names: string;
  surname: string;
  sex: Sex;
  is_living: boolean;
  profile_media_id: number | null;
  birth_display: string;
  birth_sort: number | null;
  death_display: string;
  death_sort: number | null;
}

export interface Person {
  id: number;
  title: string;
  given_names: string;
  surname: string;
  maiden_name: string;
  nickname: string;
  sex: Sex;
  is_living: boolean;
  profile_media_id: number | null;
  notes: string;
  research_notes: string;
  created_at: string;
  updated_at: string;
}

export interface FactEvent {
  id: number;
  owner_type: "person" | "family";
  owner_id: number;
  kind: string;
  label: string;
  date_text: string;
  date_qualifier: DateQualifier;
  date_sort: number | null;
  date_sort_end: number | null;
  date_display: string;
  place: string;
  description: string;
  notes: string;
  sort_order: number;
}

export interface EventInput {
  kind: string;
  label?: string;
  date_text?: string;
  place?: string;
  description?: string;
  notes?: string;
}

export interface FamilyChild {
  person: PersonSummary;
  relationship: "biological" | "adopted" | "step" | "foster";
  sort_order: number;
}

export interface Family {
  id: number;
  partner1: PersonSummary | null;
  partner2: PersonSummary | null;
  children: FamilyChild[];
  events: FactEvent[];
  notes: string;
}

export interface PersonDetail {
  person: Person;
  events: FactEvent[];
  parent_families: Family[];
  families: Family[];
  research: PersonResearch;
  missing_photos: MissingPhoto[];
  citations: Citation[];
  links: Link[];
}
export interface Link { id: number; person_id: number; kind: "findagrave" | "familysearch" | "web"; label: string; url: string }
export const links = {
  add: (personId: number, url: string, label: string) => invoke<PersonDetail>("add_link", { personId, url, label }),
  remove: (id: number) => invoke<PersonDetail>("delete_link", { id }),
};

export interface Source { id: number; title: string; author: string; publication: string; repository: string; notes: string; citation_count: number }
export interface SourceInput { title: string; author: string; publication: string; repository: string; notes: string }
export interface Citation {
  id: number; source_id: number; source_title: string; owner_type: "person" | "family" | "event"; owner_id: number;
  page: string; quality: number | null; quote: string; date_text: string; notes: string;
}
export interface CitationInput { source_id: number; page?: string; quality?: number | null; quote?: string; date_text?: string; notes?: string }
export interface SourceUse { citation_id: number; person_id: number | null; person_name: string; what: string; page: string }
export interface SourceDetail { source: Source; uses: SourceUse[] }
export interface ExportReport {
  path: string; people: number; families: number; events: number; notes: number; sources: number; citations: number; photos: number; links: number; media_folder: string | null;
}

export const sources = {
  list: (query: string) => invoke<Source[]>("list_sources", { query }),
  get: (id: number) => invoke<SourceDetail>("get_source", { id }),
  create: (input: SourceInput) => invoke<Source>("create_source", { input }),
  update: (id: number, input: SourceInput) => invoke<Source>("update_source", { id, input }),
  remove: (id: number) => invoke<number>("delete_source", { id }),
  addCitation: (ownerType: string, ownerId: number, input: CitationInput) => invoke<Citation>("add_citation", { ownerType, ownerId, input }),
  updateCitation: (id: number, input: CitationInput) => invoke<Citation>("update_citation", { id, input }),
  removeCitation: (id: number) => invoke<void>("delete_citation", { id }),
};
export interface MissingPhoto { id: number; person_id: number; person_name: string; file: string; is_primary: boolean }

// ---------- research ("to find out") ----------

export type GapItem = "birth_date" | "birth_place" | "death_date" | "death_place" | "burial_place" | "father" | "mother" | "marriage_date" | "marriage_place" | "photo";
export interface Gap { person_id: number; key: string; item: GapItem; label: string; family_id: number | null }
export interface Dismissal { key: string; label: string; note: string; created_at: string }
export interface PersonResearch { gaps: Gap[]; dismissed: Dismissal[] }
export interface ResearchRow { person: PersonSummary; birth_place: string; death_place: string; gaps: Gap[] }
export interface ResearchReport { rows: ResearchRow[]; total: number; enabled: string[] }
export const research = {
  report: () => invoke<ResearchReport>("research_report"),
  items: () => invoke<[string, string][]>("research_items"),
  setItems: (items: string[]) => invoke<void>("set_research_items", { items }),
  dismiss: (personId: number, key: string, note: string) => invoke<PersonDetail>("dismiss_gap", { personId, key, note }),
  undismiss: (personId: number, key: string) => invoke<PersonDetail>("undismiss_gap", { personId, key }),
  updateNotes: (id: number, notes: string) => invoke<void>("update_research_notes", { id, notes }),
};

export interface NewPerson {
  given_names: string;
  surname: string;
  title: string;
  maiden_name: string;
  nickname: string;
  sex: Sex;
  is_living: boolean;
  notes: string;
  birth_date: string;
  birth_place: string;
  death_date: string;
  death_place: string;
}

export type PersonRef = { kind: "existing"; id: number } | { kind: "new"; person: NewPerson };

export interface ParsedDate {
  text: string;
  qualifier: DateQualifier;
  sort: number | null;
  sort_end: number | null;
  display: string;
}

export const emptyNewPerson = (): NewPerson => ({
  given_names: "",
  surname: "",
  title: "",
  maiden_name: "",
  nickname: "",
  sex: "unknown",
  is_living: true,
  notes: "",
  birth_date: "",
  birth_place: "",
  death_date: "",
  death_place: "",
});

export const api = {
  appSettings: () => invoke<AppSettings>("app_settings"),
  appInfo: () => invoke<AppInfo>("app_info"),
  /** The system print dialog for the current screen (see the print styles in styles.css). */
  printPage: () => invoke<void>("print_page"),
  setHomePerson: (id: number | null) => invoke<TreeInfo>("set_home_person", { id }),
  noteViewed: (id: number) => invoke<void>("note_viewed", { id }),
  checkForUpdates: (force = false) => invoke<UpdateInfo | null>("check_for_updates", { force }),
  skipUpdate: (version: string) => invoke<AppSettings>("skip_update", { version }),
  setCheckUpdates: (enabled: boolean) => invoke<AppSettings>("set_check_updates", { enabled }),
  recentTrees: () => invoke<RecentTree[]>("recent_trees"),
  setTextZoom: (zoom: number) => invoke<AppSettings>("set_text_zoom", { zoom }),
  defaultTreeDir: () => invoke<string>("default_tree_dir"),
  newTree: (path: string) => invoke<TreeInfo>("new_tree", { path }),
  openTree: (path: string) => invoke<TreeInfo>("open_tree", { path }),
  closeTree: () => invoke<void>("close_tree"),
  currentTree: () => invoke<TreeInfo | null>("current_tree"),
  makeBackup: () => invoke<string>("make_backup"),
  listBackups: () => invoke<string[]>("list_backups"),

  listPeople: (query: string) => invoke<PersonSummary[]>("list_people", { query }),
  getPerson: (id: number) => invoke<PersonDetail>("get_person", { id }),
  createPerson: (input: NewPerson) => invoke<Person>("create_person", { input }),
  updatePerson: (id: number, input: NewPerson) => invoke<PersonDetail>("update_person", { id, input }),
  updatePersonNotes: (id: number, notes: string) => invoke<void>("update_person_notes", { id, notes }),
  deletePerson: (id: number) => invoke<void>("delete_person", { id }),
  restorePerson: (id: number) => invoke<void>("restore_person", { id }),

  addParent: (childId: number, parent: PersonRef) => invoke<PersonDetail>("add_parent", { childId, parent }),
  addSpouse: (personId: number, spouse: PersonRef) => invoke<PersonDetail>("add_spouse", { personId, spouse }),
  addChild: (personId: number, familyId: number | null, child: PersonRef) =>
    invoke<PersonDetail>("add_child", { personId, familyId, child, relationship: null }),
  removeChild: (familyId: number, childId: number) => invoke<void>("remove_child", { familyId, childId }),
  getFamily: (id: number) => invoke<Family>("get_family", { id }),
  updateFamilyNotes: (id: number, notes: string) => invoke<void>("update_family_notes", { id, notes }),

  addEvent: (ownerType: "person" | "family", ownerId: number, input: EventInput) =>
    invoke<FactEvent>("add_event", { ownerType, ownerId, input }),
  updateEvent: (id: number, input: EventInput) => invoke<FactEvent>("update_event", { id, input }),
  deleteEvent: (id: number) => invoke<void>("delete_event", { id }),
  eventKinds: (ownerType: "person" | "family") => invoke<string[]>("event_kinds", { ownerType }),
  previewDate: (text: string) => invoke<ParsedDate>("preview_date", { text }),
};

export function fullName(p: { given_names: string; surname: string }): string {
  return [p.given_names, p.surname].filter(Boolean).join(" ") || "(no name)";
}

/** Full name, or first given name plus surname when the full form is too long for a chart box. */
export function shortName(p: { given_names: string; surname: string }, max: number): string {
  const full = fullName(p);
  if (full.length <= max) return full;
  const first = p.given_names.trim().split(/\s+/)[0] ?? "";
  const short = [first, p.surname].filter(Boolean).join(" ");
  return short.length <= max ? short : short.slice(0, max - 1).trimEnd() + "…";
}

export function lifeSpan(p: PersonSummary): string {
  const b = p.birth_display;
  const d = p.death_display;
  if (!b && !d) return p.is_living ? "" : "deceased";
  if (p.is_living) return `${b} – living`;
  return `${b || "?"} – ${d || "?"}`;
}

export const FACT_LABELS: Record<string, string> = {
  birth: "Born",
  christening: "Christened",
  death: "Died",
  burial: "Buried",
  occupation: "Occupation",
  residence: "Lived at",
  education: "Education",
  military: "Military service",
  immigration: "Immigrated",
  marriage: "Married",
  engagement: "Engaged",
  divorce: "Divorced",
  separation: "Separated",
  custom: "Other",
};

export function factLabel(e: { kind: string; label: string }): string {
  return e.kind === "custom" && e.label ? e.label : (FACT_LABELS[e.kind] ?? e.kind);
}

export function errorText(e: unknown): string {
  if (typeof e === "string") return e;
  if (e instanceof Error) return e.message;
  return "Something went wrong.";
}

// ---------- chart graph ----------

export interface GraphChild { person_id: number; relationship: string }
export interface GraphFamily {
  id: number;
  partner1_id: number | null;
  partner2_id: number | null;
  children: GraphChild[];
  marriage_display: string;
}
export interface TreeGraph { people: PersonSummary[]; families: GraphFamily[] }

export const treeGraph = () => invoke<TreeGraph>("tree_graph");

// ---------- photos ----------

export interface MediaInfo {
  id: number;
  caption: string;
  date_text: string;
  date_display: string;
  width: number;
  height: number;
  mime: string;
  created_at: string;
}
export interface AddPhotosResult { added: MediaInfo[]; failed: string[] }
export type MediaOwner = "person" | "family" | "event";

export const photos = {
  add: (ownerType: MediaOwner, ownerId: number, paths: string[]) => invoke<AddPhotosResult>("add_photos", { ownerType, ownerId, paths }),
  list: (ownerType: MediaOwner, ownerId: number) => invoke<MediaInfo[]>("list_media", { ownerType, ownerId }),
  bytes: (id: number, thumbnail: boolean) => invoke<ArrayBuffer>("media_bytes", { id, thumbnail }),
  update: (id: number, caption: string, dateText: string) => invoke<MediaInfo>("update_media", { id, caption, dateText }),
  unlink: (id: number, ownerType: MediaOwner, ownerId: number) => invoke<void>("unlink_media", { id, ownerType, ownerId }),
  restore: (id: number, ownerType: MediaOwner, ownerId: number) => invoke<void>("restore_media", { id, ownerType, ownerId }),
  setProfile: (personId: number, mediaId: number | null) => invoke<void>("set_profile_photo", { personId, mediaId }),
  export: (id: number, dest: string) => invoke<void>("export_media", { id, dest }),
};

// ---------- GEDCOM ----------

export interface GedcomPreview { people: number; families: number; photos: number; file_name: string }
export interface PhotoOutcome { person: string; file: string; reason: string }
export interface PhotoSearchReport { folder: string; found: PhotoOutcome[]; not_found: PhotoOutcome[]; remaining: number }
export interface ImportReport {
  when: string;
  file_name: string;
  photos_found: PhotoOutcome[];
  photos_not_found: PhotoOutcome[];
  people: number;
  families: number;
  events: number;
  notes: number;
  photos_added: number;
  photos_deduplicated: number;
  photos_missing: number;
  sources_skipped: number;
  sources: number;
  citations: number;
  links: number;
  warnings: string[];
}
export interface ImportProgress {
  phase: "indexing" | "people" | "families" | "matching" | "photos" | "finishing";
  done: number;
  total: number;
  detail: string;
  matched: number | null;
  spotted: number;
  recent: string[];
}
export const gedcom = {
  control: (action: "cancel" | "skip_photos") => invoke<void>("control_import", { action }),
  saveText: (dest: string, text: string) => invoke<void>("save_text_file", { dest, text }),
  lastReport: () => invoke<ImportReport | null>("last_import_report"),
  missingCount: () => invoke<number>("missing_photo_count"),
  findMissing: (mediaDir: string) => invoke<PhotoSearchReport>("find_missing_photos", { mediaDir }),
  giveUpMissing: () => invoke<void>("give_up_missing_photos"),
  resolveMissing: (id: number, path: string) => invoke<PersonDetail>("resolve_missing_photo", { id, path }),
  dismissMissing: (id: number) => invoke<PersonDetail>("dismiss_missing_photo", { id }),
  preview: (path: string) => invoke<GedcomPreview>("preview_gedcom", { path }),
  import: (path: string, mediaDir: string | null) => invoke<ImportReport>("import_gedcom", { path, mediaDir }),
  export: (path: string, includePhotos: boolean) => invoke<ExportReport>("export_gedcom", { path, includePhotos }),
};
