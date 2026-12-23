import { useState } from "react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { Link, links, PersonDetail } from "../lib/api";
import { Dialog } from "./ui";
import { Icon } from "./Icons";

const KIND_LABEL: Record<Link["kind"], string> = { findagrave: "Find a Grave memorial", familysearch: "FamilySearch profile", web: "Web page" };

function hostOf(url: string): string {
  try { return new URL(url).hostname.replace(/^www\./, ""); } catch { return url; }
}

/** Web pages about a person, opened in the normal browser. */
export function LinkList({ personId, items, onDetail, onError }: {
  personId: number;
  items: Link[];
  onDetail: (d: PersonDetail) => void;
  onError: (e: unknown) => void;
}) {
  const [adding, setAdding] = useState(false);
  const [url, setUrl] = useState("");
  const [label, setLabel] = useState("");
  const [busy, setBusy] = useState(false);

  const open = async (l: Link) => { try { await openUrl(l.url); } catch (e) { onError(e); } };
  const add = async () => {
    setBusy(true);
    try { onDetail(await links.add(personId, url, label)); setAdding(false); setUrl(""); setLabel(""); } catch (e) { onError(e); } finally { setBusy(false); }
  };
  const remove = async (l: Link) => { try { onDetail(await links.remove(l.id)); } catch (e) { onError(e); } };

  return (
    <div className="links">
      {items.map((l) => (
        <span key={l.id} className={`link-chip ${l.kind}`}>
          <button className="link-open" onClick={() => open(l)} title={`Open ${l.url} in your browser`}>
            <Icon name="link" size="1em" />
            <span>{l.label || KIND_LABEL[l.kind]}</span>
            <span className="muted host">{hostOf(l.url)}</span>
          </button>
          <button className="link-x" aria-label={`Remove the link to ${l.label || hostOf(l.url)}`} title="Remove this link" onClick={() => remove(l)}><Icon name="close" size="0.8em" /></button>
        </span>
      ))}
      <button className="btn link cite-add" onClick={() => setAdding(true)}>{items.length ? "Add another link" : "Add a web link"}</button>

      <Dialog
        open={adding}
        title="Add a web link"
        onClose={() => setAdding(false)}
        footer={<><button className="btn" onClick={() => setAdding(false)}>Cancel</button><button className="btn primary" disabled={busy} onClick={add}>Add</button></>}
      >
        <p className="muted">Paste the address of a page about this person: their Find a Grave memorial, FamilySearch profile, an obituary, anything on the web.</p>
        <div className="form">
          <div className="field full">
            <label htmlFor="l-url">Web address</label>
            <input id="l-url" autoFocus value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://www.findagrave.com/memorial/…" />
          </div>
          <div className="field full">
            <label htmlFor="l-label">What is it? <span className="muted">(optional)</span></label>
            <input id="l-label" value={label} onChange={(e) => setLabel(e.target.value)} placeholder="e.g. Obituary in the Boston Globe" />
          </div>
        </div>
      </Dialog>
    </div>
  );
}
