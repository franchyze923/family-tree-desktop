import { useEffect, useMemo, useRef, useState } from "react";
import { fullName, lifeSpan, PersonSummary, TreeGraph, treeGraph } from "../lib/api";
import { BOX_H, BOX_W, layoutTree } from "../lib/layout";
import { usePhotoUrl } from "../lib/photos";
import { Icon } from "../components/Icons";

const ZOOMS = [0.5, 0.65, 0.8, 1, 1.25, 1.5];

const BAR_W = 5;              // colored strip on the left edge of a card
const PHOTO_D = 48;
const PHOTO_X = BAR_W + 11;
const PHOTO_CX = PHOTO_X + PHOTO_D / 2;
const TEXT_LEFT = PHOTO_X + PHOTO_D + 11;
const TEXT_W = BOX_W - TEXT_LEFT - 12;

// ---------- fitting text into a card ----------
// Names shrink a little before they are shortened, so most fit whole. Measured with a
// canvas in the same fonts the SVG uses.
const measureCache = new Map<string, number>();
let measureCtx: CanvasRenderingContext2D | null = null;
function textWidth(text: string, font: string): number {
  const key = `${font}|${text}`;
  const hit = measureCache.get(key);
  if (hit != null) return hit;
  if (!measureCtx) measureCtx = document.createElement("canvas").getContext("2d");
  if (!measureCtx) return text.length * 8;
  measureCtx.font = font;
  const w = measureCtx.measureText(text).width;
  measureCache.set(key, w);
  return w;
}
interface Fitted { text: string; size: number }
function fit(candidates: string[], maxW: number, family: string, weight: number, size: number, minSize: number): Fitted {
  const font = (s: number) => `${weight} ${s}px ${family}`;
  for (const text of candidates) {
    for (let s = size; s >= minSize; s -= 0.5) if (textWidth(text, font(s)) <= maxW) return { text, size: s };
  }
  let t = candidates[candidates.length - 1] ?? "";
  while (t.length > 1 && textWidth(`${t}…`, font(minSize)) > maxW) t = t.slice(0, -1).trimEnd();
  return { text: `${t}…`, size: minSize };
}
/** "Mary Elizabeth Katherine" → also tries "Mary E. K." and "Mary". */
function givenCandidates(given: string): string[] {
  const parts = given.trim().split(/\s+/).filter(Boolean);
  if (parts.length <= 1) return [given.trim()];
  const initials = parts.slice(1).map((w) => `${w[0]}.`).join(" ");
  return [given.trim(), `${parts[0]} ${initials}`, parts[0]];
}
function useFonts() {
  return useMemo(() => {
    const root = getComputedStyle(document.documentElement);
    const serif = root.getPropertyValue("--serif").trim() || "Georgia, serif";
    const sans = getComputedStyle(document.body).fontFamily || "system-ui, sans-serif";
    return { serif, sans };
  }, []);
}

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

const reducedMotion = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

export function TreeView({ focusId, refreshKey, onFocusChange, onShowFamily, onPrint, onOpenPerson, onError }: {
  focusId: number | null;
  refreshKey: number;
  onFocusChange: (id: number) => void;
  onShowFamily: (id: number) => void;
  onPrint: (id: number) => void;
  onOpenPerson: (id: number) => void;
  onError: (e: unknown) => void;
}) {
  const [graph, setGraph] = useState<TreeGraph | null>(null);
  const [gens, setGens] = useState(3);
  const [zoomIdx, setZoomIdx] = useState(3);
  const fonts = useFonts();
  const scroller = useRef<HTMLDivElement>(null);

  useEffect(() => { treeGraph().then(setGraph).catch(onError); }, [refreshKey, onError]);

  const effectiveFocus = useMemo(() => {
    if (!graph || graph.people.length === 0) return null;
    if (focusId != null && graph.people.some((p) => p.id === focusId)) return focusId;
    return graph.people[0].id;
  }, [graph, focusId]);

  const layout = useMemo(() => (graph && effectiveFocus != null ? layoutTree(graph, effectiveFocus, gens, gens) : null), [graph, effectiveFocus, gens]);
  const zoom = ZOOMS[zoomIdx];

  // Scroll so the focus box is centered whenever the chart changes: instantly the first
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

  const focusPerson: PersonSummary | undefined = graph?.people.find((p) => p.id === effectiveFocus);

  if (!graph) return <div className="content"><div className="empty">Loading…</div></div>;
  if (!layout || !focusPerson) return <div className="content"><div className="empty">Add some people first, then come back to see the tree.</div></div>;

  return (
    <div className="tree-screen">
      <div className="tree-bar">
        <span>Centered on <strong>{fullName(focusPerson)}</strong></span>
        <button className="btn" onClick={() => onOpenPerson(focusPerson.id)}>Open details</button>
        <button className="btn" onClick={() => onShowFamily(focusPerson.id)} title="This person with their spouse, parents and children"><Icon name="family" /> Family</button>
        <button className="btn" onClick={() => onPrint(focusPerson.id)} title="Four generations of ancestors on one page"><Icon name="print" /> Print chart</button>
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
          aria-label={`Family tree centered on ${fullName(focusPerson)}`}
        >
          <defs>
            <filter id="box-shadow" x="-10%" y="-20%" width="120%" height="160%">
              <feDropShadow dx="0" dy="3" stdDeviation="4" floodColor="#4a3a22" floodOpacity="0.13" />
            </filter>
            <clipPath id="card-clip" clipPathUnits="userSpaceOnUse"><rect width={BOX_W} height={BOX_H} rx={14} /></clipPath>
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
              <title>{fullName(b.person)}{lifeSpan(b.person) ? `, ${lifeSpan(b.person)}` : ""}. {b.focus ? "Click to open details." : "Click to center the tree here."}</title>
              {b.focus && <rect className="halo" x={-5} y={-5} width={BOX_W + 10} height={BOX_H + 10} rx={19} />}
              <rect className="card" width={BOX_W} height={BOX_H} rx={14} filter="url(#box-shadow)" />
              <rect className="bar" width={BAR_W} height={BOX_H} clipPath="url(#card-clip)" />
              <Portrait mediaId={b.person.profile_media_id} clipId={`clip-${b.person.id}-${Math.round(b.x)}-${Math.round(b.y)}`} />
              {(() => {
                const given = fit(givenCandidates(b.person.given_names), TEXT_W, fonts.serif, 500, 15, 12.5);
                const surname = fit([b.person.surname.trim()], TEXT_W, fonts.serif, 700, 16, 12.5);
                const years = fit([lifeSpan(b.person)], TEXT_W, fonts.sans, 400, 12.5, 11);
                const oneLine = !b.person.given_names.trim() || !b.person.surname.trim();
                return oneLine ? (
                  <>
                    <text className="name surname" x={TEXT_LEFT} y={34} style={{ fontSize: surname.size }}>{(b.person.given_names.trim() ? given : surname).text}</text>
                    <text className="years" x={TEXT_LEFT} y={55} style={{ fontSize: years.size }}>{years.text}</text>
                  </>
                ) : (
                  <>
                    <text className="name given" x={TEXT_LEFT} y={26} style={{ fontSize: given.size }}>{given.text}</text>
                    <text className="name surname" x={TEXT_LEFT} y={45} style={{ fontSize: surname.size }}>{surname.text}</text>
                    <text className="years" x={TEXT_LEFT} y={64} style={{ fontSize: years.size }}>{years.text}</text>
                  </>
                );
              })()}
            </g>
          ))}
        </svg>
        </div>
      </div>
      <div className="tree-hint muted">Click a box to center the tree on that person. Click the center box to open their details.</div>
    </div>
  );
}
