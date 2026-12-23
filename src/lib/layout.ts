// Hourglass chart layout: ancestors above the focus person, descendants (with spouses) below.
// Pure functions, no DOM. Coordinates are in SVG units; boxes are placed by top-left corner.
import type { GraphFamily, PersonSummary, TreeGraph } from "./api";

export const BOX_W = 250;
export const BOX_H = 78;
export const H_GAP = 28;      // between sibling subtrees
export const SPOUSE_GAP = 22; // between a person and their spouse
export const V_GAP = 76;      // between generation rows
export const PAD = 40;

export interface ChartBox { person: PersonSummary; x: number; y: number; focus: boolean; gen: number }
export interface ChartLine { d: string; kind: "marriage" | "descent" }

/** A smooth S-curve from one point straight down (or up) to another: the branch look. */
function branch(x1: number, y1: number, x2: number, y2: number): string {
  const my = (y1 + y2) / 2;
  return `M${x1} ${y1} C${x1} ${my}, ${x2} ${my}, ${x2} ${y2}`;
}
export interface ChartLayout { boxes: ChartBox[]; lines: ChartLine[]; width: number; height: number; focus: ChartBox | null }

interface Index {
  people: Map<number, PersonSummary>;
  familiesOf: Map<number, GraphFamily[]>;     // as partner
  parentFamilyOf: Map<number, GraphFamily>;   // first family where person is a child
}

function index(graph: TreeGraph): Index {
  const people = new Map(graph.people.map((p) => [p.id, p]));
  const familiesOf = new Map<number, GraphFamily[]>();
  const parentFamilyOf = new Map<number, GraphFamily>();
  for (const f of graph.families) {
    for (const pid of [f.partner1_id, f.partner2_id]) {
      if (pid == null) continue;
      if (!familiesOf.has(pid)) familiesOf.set(pid, []);
      familiesOf.get(pid)!.push(f);
    }
    for (const c of f.children) if (!parentFamilyOf.has(c.person_id)) parentFamilyOf.set(c.person_id, f);
  }
  return { people, familiesOf, parentFamilyOf };
}

const rowY = (gen: number) => gen * (BOX_H + V_GAP);
const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);

// ---------- descendants ----------

interface DescFamily { spouseId: number | null; children: DescNode[]; pairW: number; childW: number; blockW: number }
interface DescNode { id: number; families: DescFamily[]; width: number; personXRel: number }

function buildDesc(ix: Index, id: number, depth: number, maxDown: number, seen: Set<number>): DescNode {
  const leaf = (): DescNode => ({ id, families: [], width: BOX_W, personXRel: 0 });
  if (seen.has(id) || depth >= maxDown) return leaf();
  seen.add(id);
  const fams = (ix.familiesOf.get(id) ?? []).filter((f) => ix.people.has(f.partner1_id ?? -1) || ix.people.has(f.partner2_id ?? -1) || f.children.length);
  const families: DescFamily[] = [];
  fams.forEach((f, i) => {
    const other = f.partner1_id === id ? f.partner2_id : f.partner1_id;
    const spouseId = other != null && ix.people.has(other) ? other : null;
    const children = f.children.filter((c) => ix.people.has(c.person_id)).map((c) => buildDesc(ix, c.person_id, depth + 1, maxDown, seen));
    const pairW = (i === 0 ? BOX_W : 0) + (spouseId != null ? (i === 0 ? SPOUSE_GAP : 0) + BOX_W : 0);
    const childW = children.length ? sum(children.map((c) => c.width)) + (children.length - 1) * H_GAP : 0;
    if (i > 0 && pairW === 0 && childW === 0) return;
    families.push({ spouseId, children, pairW, childW, blockW: Math.max(pairW, childW) });
  });
  if (families.length === 0) return leaf();
  const width = sum(families.map((f) => f.blockW)) + (families.length - 1) * H_GAP;
  const personXRel = (families[0].blockW - families[0].pairW) / 2;
  return { id, families, width, personXRel };
}

function placeDesc(ix: Index, node: DescNode, x0: number, gen: number, out: ChartLayout, focusId: number): number {
  const y = rowY(gen);
  const person = ix.people.get(node.id)!;
  if (node.families.length === 0) {
    out.boxes.push({ person, x: x0, y, focus: node.id === focusId, gen });
    return x0;
  }
  let cursor = x0;
  let personX = x0;
  node.families.forEach((fam, i) => {
    const pairX = cursor + (fam.blockW - fam.pairW) / 2;
    let spouseX: number | null = null;
    if (i === 0) {
      personX = pairX;
      out.boxes.push({ person, x: personX, y, focus: node.id === focusId, gen });
      if (fam.spouseId != null) spouseX = personX + BOX_W + SPOUSE_GAP;
    } else if (fam.spouseId != null) {
      spouseX = pairX;
    }
    const midY = y + BOX_H / 2;
    let anchorX: number;
    let anchorY: number;
    if (spouseX != null) {
      out.boxes.push({ person: ix.people.get(fam.spouseId!)!, x: spouseX, y, focus: false, gen });
      // marriage line from the person to this spouse
      out.lines.push({ d: `M${personX + BOX_W} ${midY} H${spouseX}`, kind: "marriage" });
      anchorX = i === 0 ? personX + BOX_W + SPOUSE_GAP / 2 : spouseX - Math.min(H_GAP, SPOUSE_GAP) / 2;
      anchorY = midY;
    } else {
      anchorX = personX + BOX_W / 2;
      anchorY = y + BOX_H;
    }
    if (fam.children.length) {
      const busY = rowY(gen + 1) - V_GAP / 2;
      let cx = cursor + (fam.blockW - fam.childW) / 2;
      const centers: number[] = [];
      for (const child of fam.children) {
        const left = placeDesc(ix, child, cx, gen + 1, out, focusId);
        centers.push(left + BOX_W / 2);
        cx += child.width + H_GAP;
      }
      // A short stem down from the couple, then one smooth branch to each child.
      out.lines.push({ d: `M${anchorX} ${anchorY} V${busY}`, kind: "descent" });
      for (const c of centers) out.lines.push({ d: branch(anchorX, busY, c, rowY(gen + 1)), kind: "descent" });
    }
    cursor += fam.blockW + H_GAP;
  });
  return personX;
}

// ---------- ancestors ----------

interface AncNode { id: number; parents: AncNode[]; width: number }

function buildAnc(ix: Index, id: number, depth: number, maxUp: number, seen: Set<number>): AncNode {
  if (seen.has(id) || depth >= maxUp) return { id, parents: [], width: BOX_W };
  seen.add(id);
  const pf = ix.parentFamilyOf.get(id);
  const parentIds = pf ? [pf.partner1_id, pf.partner2_id].filter((p): p is number => p != null && ix.people.has(p)) : [];
  const parents = parentIds.map((p) => buildAnc(ix, p, depth + 1, maxUp, seen));
  const width = parents.length ? Math.max(BOX_W, sum(parents.map((p) => p.width)) + (parents.length - 1) * H_GAP) : BOX_W;
  return { id, parents, width };
}

/** Places this node's parents (not the node itself) centered above `centerX`. */
function placeAncParents(ix: Index, node: AncNode, centerX: number, gen: number, out: ChartLayout) {
  if (node.parents.length === 0) return;
  const total = sum(node.parents.map((p) => p.width)) + (node.parents.length - 1) * H_GAP;
  let cx = centerX - total / 2;
  const childTop = rowY(gen);
  const busY = childTop - V_GAP / 2;
  const centers: number[] = [];
  for (const parent of node.parents) {
    const pc = cx + parent.width / 2;
    centers.push(pc);
    out.boxes.push({ person: ix.people.get(parent.id)!, x: pc - BOX_W / 2, y: rowY(gen - 1), focus: false, gen: gen - 1 });
    placeAncParents(ix, parent, pc, gen - 1, out);
    cx += parent.width + H_GAP;
  }
  if (centers.length === 2) {
    out.lines.push({ d: `M${centers[0] + BOX_W / 2} ${rowY(gen - 1) + BOX_H / 2} H${centers[1] - BOX_W / 2}`, kind: "marriage" });
  }
  out.lines.push({ d: `M${centerX} ${childTop} V${busY}`, kind: "descent" });
  for (const c of centers) out.lines.push({ d: branch(centerX, busY, c, rowY(gen - 1) + BOX_H), kind: "descent" });
}

// ---------- combine ----------

export function layoutTree(graph: TreeGraph, focusId: number, up: number, down: number): ChartLayout {
  const ix = index(graph);
  const out: ChartLayout = { boxes: [], lines: [], width: 0, height: 0, focus: null };
  if (!ix.people.has(focusId)) return out;

  const desc = buildDesc(ix, focusId, 0, down, new Set());
  const anc = buildAnc(ix, focusId, 0, up, new Set());
  const ancHalf = anc.parents.length ? anc.width / 2 : 0;
  const focusCenterRel = desc.personXRel + BOX_W / 2;
  const x0 = Math.max(0, ancHalf - focusCenterRel);

  const personX = placeDesc(ix, desc, x0, 0, out, focusId);
  placeAncParents(ix, anc, personX + BOX_W / 2, 0, out);

  // Normalize to positive coordinates with padding.
  const minX = Math.min(...out.boxes.map((b) => b.x));
  const minY = Math.min(...out.boxes.map((b) => b.y));
  const dx = PAD - minX;
  const dy = PAD - minY;
  for (const b of out.boxes) { b.x += dx; b.y += dy; }
  out.lines = out.lines.map((l) => ({ ...l, d: translatePath(l.d, dx, dy) }));
  out.width = Math.max(...out.boxes.map((b) => b.x)) + BOX_W + PAD;
  out.height = Math.max(...out.boxes.map((b) => b.y)) + BOX_H + PAD;
  out.focus = out.boxes.find((b) => b.focus) ?? null;
  return out;
}

/** Shift an absolute M/H/V/C path by (dx, dy). */
function translatePath(d: string, dx: number, dy: number): string {
  return d.replace(/([MHVC])([^MHVC]*)/g, (_m, cmd: string, args: string) => {
    const nums = args.trim().split(/[\s,]+/).filter(Boolean).map(Number);
    if (cmd === "H") return `H${nums[0] + dx}`;
    if (cmd === "V") return `V${nums[0] + dy}`;
    const pts: string[] = [];
    for (let i = 0; i < nums.length; i += 2) pts.push(`${nums[i] + dx} ${nums[i + 1] + dy}`);
    return cmd + pts.join(", ");
  });
}
