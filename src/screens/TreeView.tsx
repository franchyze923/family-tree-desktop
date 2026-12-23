import { useEffect, useMemo, useRef, useState } from "react";
import { fullName, lifeSpan, PersonSummary, shortName, TreeGraph, treeGraph } from "../lib/api";
import { BOX_H, BOX_W, layoutTree } from "../lib/layout";
import { usePhotoUrl } from "../lib/photos";

const ZOOMS = [0.5, 0.65, 0.8, 1, 1.25, 1.5];

const PHOTO_D = 44;
const PHOTO_X = 10;
const PHOTO_CX = PHOTO_X + PHOTO_D / 2;
const TEXT_LEFT = PHOTO_X + PHOTO_D + 9;

/** Round portrait with a thin cream ring; a quiet silhouette when there is no photo. */
function Portrait({ mediaId, clipId }: { mediaId: number | null; clipId: string }) {
  const url = usePhotoUrl(mediaId, "thumb");
  const cy = BOX_H / 2;
  const r = PHOTO_D / 2;
  if (!url) {
    return (
      <g className="silhouette" transform={`translate(${PHOTO_CX} ${cy})`}>
        <circle r={r} />
        <circle cy={-4} r={7} />
        <path d={`M${-13} ${r - 2} a13 13 0 0 1 26 0`} />
      </g>
    );
  }
  return (
    <>
      <clipPath id={clipId}><circle cx={PHOTO_CX} cy={cy} r={r} /></clipPath>
      <image href={url} x={PHOTO_X} y={cy - r} width={PHOTO_D} height={PHOTO_D} preserveAspectRatio="xMidYMid slice" clipPath={`url(#${clipId})`} />
      <circle className="ring" cx={PHOTO_CX} cy={cy} r={r} />
    </>
  );
}

/** Frame colour by generation: deep green for the oldest row, light leaf green for the youngest. */
function genColour(gen: number, minGen: number, maxGen: number): string {
  const t = maxGen === minGen ? 0.5 : (gen - minGen) / (maxGen - minGen);
  const from = [47, 79, 43];    // #2f4f2b
  const to = [142, 178, 122];   // #8eb27a
  const c = from.map((f, i) => Math.round(f + (to[i] - f) * t));
  return `rgb(${c[0]} ${c[1]} ${c[2]})`;
}

const reducedMotion = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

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

  // Scroll so the focus box is centred whenever the chart changes: instantly the first
  // time, with a gentle slide after that (unless the system asks for no motion).
  const settled = useRef(false);
  useEffect(() => {
    const el = scroller.current;
    if (!el || !layout?.focus) return;
    const fx = (layout.focus.x + BOX_W / 2) * zoom;
    const fy = (layout.focus.y + BOX_H / 2) * zoom;
    const behavior: ScrollBehavior = settled.current && !reducedMotion() ? "smooth" : "auto";
    el.scrollTo({ left: fx - el.clientWidth / 2, top: fy - el.clientHeight / 2, behavior });
    settled.current = true;
  }, [layout, zoom]);

  const [minGen, maxGen] = useMemo(() => {
    if (!layout) return [0, 0];
    const gs = layout.boxes.map((b) => b.gen);
    return [Math.min(...gs), Math.max(...gs)];
  }, [layout]);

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
          <defs>
            <filter id="box-shadow" x="-10%" y="-20%" width="120%" height="150%">
              <feDropShadow dx="0" dy="2" stdDeviation="2.2" floodColor="#4a3a22" floodOpacity="0.22" />
            </filter>
          </defs>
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
              <rect width={BOX_W} height={BOX_H} rx={10} filter="url(#box-shadow)" style={b.focus ? undefined : { stroke: genColour(b.gen, minGen, maxGen) }} />
              <Portrait mediaId={b.person.profile_media_id} clipId={`clip-${b.person.id}-${Math.round(b.x)}-${Math.round(b.y)}`} />
              <text className="name" x={TEXT_LEFT} y={27}>{shortName(b.person, 19)}</text>
              <text className="years" x={TEXT_LEFT} y={47}>{truncate(lifeSpan(b.person), 22)}</text>
            </g>
          ))}
        </svg>
        </div>
      </div>
      <div className="tree-hint muted">Click a box to centre the tree on that person. Click the centre box to open their details.</div>
    </div>
  );
}
