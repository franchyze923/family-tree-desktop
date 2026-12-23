import { useCallback, useEffect, useRef, useState } from "react";
import { open, save } from "@tauri-apps/plugin-dialog";
import { MediaInfo, MediaOwner, MissingPhoto, PersonDetail, gedcom, photos } from "../lib/api";
import { MissingPhotoFinder } from "./GedcomImporter";
import { Icon } from "./Icons";
import { usePhotoUrl } from "../lib/photos";
import { Avatar, Dialog } from "./ui";
import { DateHint } from "./PersonForm";

export const PHOTO_FILTER = [{ name: "Photos", extensions: ["jpg", "jpeg", "png", "heic", "heif", "gif", "webp", "tif", "tiff", "bmp"] }];

/** Pick one photo, attach it to the person and make it their profile photo. Returns the media id, or null if cancelled. */
export async function pickProfilePhoto(personId: number): Promise<number | null> {
  const picked = await open({ title: "Choose a photo", multiple: false, directory: false, filters: PHOTO_FILTER });
  if (!picked) return null;
  const path = Array.isArray(picked) ? picked[0] : picked;
  const result = await photos.add("person", personId, [path]);
  const added = result.added[0];
  if (!added) return null;
  await photos.setProfile(personId, added.id);
  return added.id;
}

/** The initial circle as a button that uploads a profile photo. */
export function AvatarButton({ person, size, busy, onClick }: {
  person: { given_names: string; surname: string; sex: string; profile_media_id: number | null };
  size?: "lg";
  busy?: boolean;
  onClick: () => void;
}) {
  const name = [person.given_names, person.surname].filter(Boolean).join(" ") || "this person";
  const label = person.profile_media_id ? `Change ${name}'s photo` : `Add a photo of ${name}`;
  return (
    <button className={`avatar-btn ${size ?? ""} ${busy ? "busy" : ""}`} onClick={(e) => { e.stopPropagation(); onClick(); }} disabled={busy} title={label} aria-label={label}>
      <Avatar sex={person.sex} name={name} size={size} mediaId={person.profile_media_id} />
      <span className="avatar-badge" aria-hidden="true"><Icon name="camera" size="0.95em" /></span>
    </button>
  );
}

function Thumb({ media, onClick, isProfile }: { media: MediaInfo; onClick: () => void; isProfile: boolean }) {
  const url = usePhotoUrl(media.id, "thumb");
  return (
    <button className={`photo-thumb ${isProfile ? "profile" : ""}`} onClick={onClick} title={media.caption || "Photo"}>
      <span className="photo-frame">{url ? <img src={url} alt={media.caption || ""} /> : <span className="photo-loading" />}</span>
      {isProfile && <span className="photo-badge">Profile</span>}
      {(media.caption || media.date_display) && <span className="photo-caption">{media.caption || media.date_display}</span>}
    </button>
  );
}

/**
 * Photo strip for a person or family: thumbnails, an Add button, and a viewer dialog
 * with caption, date, profile-photo and remove controls.
 */
export function PhotoSection({ ownerType, ownerId, profileMediaId, openPickerSignal, onProfileChange, onError, notify }: {
  ownerType: MediaOwner;
  /** Increment to open the "choose photos" dialog from outside. */
  openPickerSignal?: number;
  ownerId: number;
  profileMediaId?: number | null;
  onProfileChange?: (mediaId: number | null) => void;
  onError: (e: unknown) => void;
  notify: (text: string, action?: { label: string; run: () => void }) => void;
}) {
  const [items, setItems] = useState<MediaInfo[]>([]);
  const [busy, setBusy] = useState(false);
  const [viewing, setViewing] = useState<number | null>(null); // index into items

  const load = useCallback(() => photos.list(ownerType, ownerId).then(setItems).catch(onError), [ownerType, ownerId, onError]);
  useEffect(() => { load(); }, [load]);

  const add = async () => {
    try {
      const picked = await open({ title: "Choose photos", multiple: true, directory: false, filters: PHOTO_FILTER });
      if (!picked) return;
      const paths = Array.isArray(picked) ? picked : [picked];
      setBusy(true);
      const result = await photos.add(ownerType, ownerId, paths);
      await load();
      if (result.failed.length) notify(`${result.added.length} added. Could not add: ${result.failed.join("; ")}`);
      else notify(result.added.length === 1 ? "Photo added." : `${result.added.length} photos added.`);
    } catch (e) { onError(e); } finally { setBusy(false); }
  };
  const lastSignal = useRef(openPickerSignal ?? 0);
  useEffect(() => {
    if (openPickerSignal && openPickerSignal !== lastSignal.current) { lastSignal.current = openPickerSignal; add(); }
  }, [openPickerSignal]); // eslint-disable-line react-hooks/exhaustive-deps

  const current = viewing != null ? items[viewing] : null;

  return (
    <div className="section">
      <div className="section-head">
        <h2>Photos</h2>
        <span className="spacer" />
        <button className="btn" onClick={add} disabled={busy}>{busy ? "Adding…" : <><Icon name="plus" /> Add photos…</>}</button>
      </div>
      <div className="section-body">
        {items.length === 0 ? (
          <span className="muted">No photos yet. Click “Add photos…” and choose one or more pictures.</span>
        ) : (
          <div className="photo-grid">
            {items.map((m, i) => <Thumb key={m.id} media={m} isProfile={m.id === profileMediaId} onClick={() => setViewing(i)} />)}
          </div>
        )}
      </div>

      {current && (
        <PhotoViewer
          media={current}
          index={viewing!}
          count={items.length}
          ownerType={ownerType}
          ownerId={ownerId}
          isProfile={current.id === profileMediaId}
          canBeProfile={ownerType === "person" && !!onProfileChange}
          onPrev={() => setViewing((v) => (v! > 0 ? v! - 1 : v))}
          onNext={() => setViewing((v) => (v! < items.length - 1 ? v! + 1 : v))}
          onClose={() => setViewing(null)}
          onChanged={(m) => setItems((xs) => xs.map((x) => (x.id === m.id ? m : x)))}
          onSetProfile={async (mid) => {
            try { await photos.setProfile(ownerId, mid); onProfileChange?.(mid); } catch (e) { onError(e); }
          }}
          onRemoved={async () => {
            const m = current;
            try {
              await photos.unlink(m.id, ownerType, ownerId);
              setViewing(null);
              if (m.id === profileMediaId) onProfileChange?.(null);
              await load();
              notify("Photo removed.", { label: "Undo", run: () => photos.restore(m.id, ownerType, ownerId).then(load).catch(onError) });
            } catch (e) { onError(e); }
          }}
          onError={onError}
        />
      )}
    </div>
  );
}

function PhotoViewer({ media, index, count, isProfile, canBeProfile, onPrev, onNext, onClose, onChanged, onSetProfile, onRemoved, onError }: {
  media: MediaInfo;
  index: number;
  count: number;
  ownerType: MediaOwner;
  ownerId: number;
  isProfile: boolean;
  canBeProfile: boolean;
  onPrev: () => void;
  onNext: () => void;
  onClose: () => void;
  onChanged: (m: MediaInfo) => void;
  onSetProfile: (mediaId: number | null) => Promise<void>;
  onRemoved: () => Promise<void>;
  onError: (e: unknown) => void;
}) {
  const url = usePhotoUrl(media.id, "full");
  const [caption, setCaption] = useState(media.caption);
  const [dateText, setDateText] = useState(media.date_text);
  const [confirm, setConfirm] = useState(false);
  const timer = useRef<number | undefined>(undefined);

  useEffect(() => { setCaption(media.caption); setDateText(media.date_text); setConfirm(false); }, [media.id, media.caption, media.date_text]);

  const saveSoon = (c: string, d: string) => {
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => photos.update(media.id, c, d).then(onChanged).catch(onError), 500);
  };

  const saveCopy = async () => {
    try {
      const dest = await save({ title: "Save a copy of this photo", defaultPath: `${caption || "photo"}.jpg`, filters: [{ name: "JPEG photo", extensions: ["jpg"] }] });
      if (dest) await photos.export(media.id, dest);
    } catch (e) { onError(e); }
  };

  return (
    <Dialog
      open
      wide
      title={`Photo ${index + 1} of ${count}`}
      onClose={onClose}
      footer={
        <>
          <button className="btn danger left" onClick={() => setConfirm(true)}>Remove</button>
          <button className="btn" onClick={onPrev} disabled={index === 0}>‹ Previous</button>
          <button className="btn" onClick={onNext} disabled={index >= count - 1}>Next ›</button>
          <button className="btn primary" onClick={onClose}>Done</button>
        </>
      }
    >
      <div className="viewer">
        <div className="viewer-image">{url ? <img src={url} alt={caption} /> : <span className="photo-loading" />}</div>
        <div className="viewer-side">
          <div className="field">
            <label htmlFor="pcap">Caption</label>
            <input id="pcap" value={caption} onChange={(e) => { setCaption(e.target.value); saveSoon(e.target.value, dateText); }} placeholder="Who, where, what…" />
          </div>
          <div className="field">
            <label htmlFor="pdate">When was it taken?</label>
            <input id="pdate" value={dateText} onChange={(e) => { setDateText(e.target.value); saveSoon(caption, e.target.value); }} placeholder="e.g. Jul 1975, about 1960" />
            <DateHint text={dateText} />
          </div>
          {canBeProfile && (
            isProfile
              ? <button className="btn" onClick={() => onSetProfile(null)} title="Click to stop using this as the profile photo"><Icon name="check" /> Profile photo</button>
              : <button className="btn" onClick={() => onSetProfile(media.id)}><Icon name="person" /> Use as profile photo</button>
          )}
          <button className="btn" onClick={saveCopy}>Save a copy…</button>
          <div className="muted small">Stored at {media.width} × {media.height}. Saved automatically.</div>
          {confirm && (
            <div className="confirm-box">
              <p>Remove this photo from here? You can undo right afterwards.</p>
              <div className="row">
                <button className="btn" onClick={() => setConfirm(false)}>Keep</button>
                <button className="btn danger" onClick={onRemoved}>Remove</button>
              </div>
            </div>
          )}
        </div>
      </div>
    </Dialog>
  );
}


/**
 * Photos an import referenced for this person that were never found. Shows the original
 * file name and path, lets the user pick the file by hand, search a folder, or give up.
 */
export function MissingPhotoList({ items, onDetail, onError, notify }: {
  items: MissingPhoto[];
  onDetail: (d: PersonDetail) => void;
  onError: (e: unknown) => void;
  notify: (text: string) => void;
}) {
  const [busyId, setBusyId] = useState<number | null>(null);
  const [finderOpen, setFinderOpen] = useState(false);
  if (items.length === 0) return null;

  const pickFile = async (m: MissingPhoto) => {
    try {
      const picked = await open({ title: `Find “${baseName(m.file)}”`, multiple: false, directory: false, filters: PHOTO_FILTER });
      if (!picked) return;
      const path = Array.isArray(picked) ? picked[0] : picked;
      setBusyId(m.id);
      onDetail(await gedcom.resolveMissing(m.id, path));
      notify("Photo added.");
    } catch (e) { onError(e); } finally { setBusyId(null); }
  };
  const giveUp = async (m: MissingPhoto) => {
    try { onDetail(await gedcom.dismissMissing(m.id)); } catch (e) { onError(e); }
  };

  return (
    <div className="missing-photos">
      <div className="missing-head">
        <span>{items.length === 1 ? "1 photo from the old program has not been found yet." : `${items.length} photos from the old program have not been found yet.`}</span>
        <button className="btn link" onClick={() => setFinderOpen(true)}>Look in a folder…</button>
      </div>
      <ul>
        {items.map((m) => (
          <li key={m.id}>
            <span className="file">
              <strong>{baseName(m.file)}</strong>{m.is_primary && <span className="tag">main photo</span>}
              <span className="path muted">{m.file}</span>
            </span>
            <span className="row-actions">
              <button className="btn" disabled={busyId === m.id} onClick={() => pickFile(m)}>{busyId === m.id ? "Adding…" : "Find this file…"}</button>
              <button className="btn link" onClick={() => giveUp(m)}>Give up</button>
            </span>
          </li>
        ))}
      </ul>
      <MissingPhotoFinder open={finderOpen} onClose={() => setFinderOpen(false)} onError={onError} />
    </div>
  );
}

function baseName(file: string): string {
  return file.split(/[\\/]/).pop() || file;
}