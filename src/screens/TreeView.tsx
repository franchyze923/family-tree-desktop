import { useEffect, useMemo, useRef, useState } from "react";
import { fullName, lifeSpan, PersonSummary, shortName, TreeGraph, treeGraph } from "../lib/api";
import { BOX_H, BOX_W, layoutTree } from "../lib/layout";
import { usePhotoUrl } from "../lib/photos";

const ZOOMS = [0.5, 0.65, 0.8, 1, 1.25, 1.5];

const PHOTO_D = 44;

function BoxPhoto({ mediaId, clipId }: { mediaId: number; clipId: string }) {
  const url = usePhotoUrl(mediaId, "thumb");
  if (!url) return null;
  return (
    <>
      <clipPath id={clipId}><circle cx={9 + PHOTO_D / 2} cy={BOX_H / 2} r={PHOTO_D / 2} /></clipPath>
      <image href={url} x={9} y={(BOX_H - PHOTO_D) / 2} width={PHOTO_D} height={PHOTO_D} preserveAspectRatio="xMidYMid slice" clipPath={`url(#${clipId})`} />
    </>
  );
}

function truncate(s: string, max: number) {
  return s.length > max ? s.slice(0, max - 1).trimEnd() + "…" : s;
}

export function TreeView({ focusId, refreshKey, onFocusChange, onOpenPerson, onError }: {
  focusId: number | null;
  refreshKey: number;
  onFocusChange: (id: number) => void;
  onOpenPerson: (id: number) => void;
  onError: (e: unknown) => void;
}) {
  const [graph, setGraph] = useState<TreeGraph | null>(null);
  const [gens, setGens] = useState(3);
  const [zoomIdx, setZoomIdx] = useState(3);
  const scroller = useRef<HTMLDivElement>(null);

  useEffect(() => { treeGraph().then(setGraph).catch(onError); }, [refreshKey, onError]);

  const effectiveFocus = useMemo(() => {
    if (!graph || graph.people.length === 0) return null;
    if (focusId != null && graph.people.some((p) => p.id === focusId)) return focusId;
    return graph.people[0].id;
  }, [graph, focusId]);

  const layout = useMemo(() => (graph && effectiveFocus != null ? layoutTree(graph, effectiveFocus, gens, gens) : null), [graph, effectiveFocus, gens]);
  const zoom = ZOOMS[zoomIdx];

  // Scroll so the focus box is centred whenever the chart changes.
  useEffect(() => {
    const el = scroller.current;
    if (!el || !layout?.focus) return;
    const fx = (layout.focus.x + BOX_W / 2) * zoom;
    const fy = (layout.focus.y + BOX_H / 2) * zoom;
    el.scrollTo({ left: fx - el.clientWidth / 2, top: fy - el.clientHeight / 2 });
  }, [layout, zoom]);

  const focusPerson: PersonSummary | undefined = graph?.people.find((p) => p.id === effectiveFocus);

  if (!graph) return <div className="content"><div className="empty">Loading…</div></div>;
  if (!layout || !focusPerson) return <div className="content"><div className="empty">Add some people first, then come back to see the tree.</div></div>;

  return (
    <div className="tree-screen">
      <div className="tree-bar">
        <span>Centred on <strong>{fullName(focusPerson)}</strong></span>
        <button className="btn" onClick={() => onOpenPerson(focusPerson.id)}>Open details</button>
        <span className="spacer" />
        <label className="muted">Generations
          <select value={gens} onChange={(e) => setGens(Number(e.target.value))}>
            {[2, 3, 4, 5].map((n) => <option key={n} value={n}>{n}</option>)}
          </select>
        </label>
        <button className="btn" onClick={() => setZoomIdx((i) => Math.max(0, i - 1))} disabled={zoomIdx === 0} aria-label="Zoom out">−</button>
        <span className="muted zoom-label">{Math.round(zoom * 100)}%</span>
        <button className="btn" onClick={() => setZoomIdx((i) => Math.min(ZOOMS.length - 1, i + 1))} disabled={zoomIdx === ZOOMS.length - 1} aria-label="Zoom in">+</button>
      </div>
      <div className="tree-scroll" ref={scroller}>
        <div className="tree-canvas">
        <svg
          className="tree-svg"
          width={layout.width * zoom}
          height={layout.height * zoom}
          viewBox={`0 0 ${layout.width} ${layout.height}`}
          role="img"
          aria-label={`Family tree centred on ${fullName(focusPerson)}`}
        >
          {layout.lines.map((l, i) => <path key={i} d={l.d} className={`tree-line ${l.kind}`} />)}
          {layout.boxes.map((b) => (
            <g
              key={`${b.person.id}-${b.x}-${b.y}`}
              className={`tree-box ${b.person.sex} ${b.focus ? "focus" : ""}`}
              transform={`translate(${b.x} ${b.y})`}
              onClick={() => (b.focus ? onOpenPerson(b.person.id) : onFocusChange(b.person.id))}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); b.focus ? onOpenPerson(b.person.id) : onFocusChange(b.person.id); } }}
            >
              <title>{fullName(b.person)}{lifeSpan(b.person) ? `, ${lifeSpan(b.person)}` : ""}. {b.focus ? "Click to open details." : "Click to centre the tree here."}</title>
              <rect width={BOX_W} height={BOX_H} rx={8} />
              {b.person.profile_media_id != null && <BoxPhoto mediaId={b.person.profile_media_id} clipId={`clip-${b.person.id}-${Math.round(b.x)}-${Math.round(b.y)}`} />}
              {(() => {
                const hasPhoto = b.person.profile_media_id != null;
                const left = hasPhoto ? 9 + PHOTO_D + 8 : 0;
                const cx = left + (BOX_W - left) / 2;
                const maxChars = hasPhoto ? 17 : 25;
                return (
                  <>
                    <text className="name" x={cx} y={26} textAnchor="middle">{shortName(b.person, maxChars)}</text>
                    <text className="years" x={cx} y={47} textAnchor="middle">{truncate(lifeSpan(b.person), hasPhoto ? 20 : 30)}</text>
                  </>
                );
              })()}
            </g>
          ))}
        </svg>
        </div>
      </div>
      <div className="tree-hint muted">Click a box to centre the tree on that person. Click the centre box to open their details.</div>
    </div>
  );
}
