import type {
  DiagramLayout, DiagramSpec, EdgeSpec, GroupSpec, NodeSpec, PositionedEdge, PositionedGroup, PositionedNode,
} from '../../core/schema';
import { hasMathSyntax, measureRichLine, ownLookup } from '../../core/math';
import { normalizeCleanFlow } from './enforcer';
import { computeCleanPlot } from './plot';
import { COLOR, GEO, LINE, TYPE, paintFromColor, wireColor } from './tokens';

export interface Pt { x: number; y: number }
export interface Box extends Pt { width: number; height: number }
type Side = 'top' | 'bottom' | 'left' | 'right';

export interface TextLine { text: string; size: number; weight: number; tone: 'label' | 'sub'; height: number }
export interface HeaderText { text: string; x: number; y: number; size: number; weight: number; fill: string }
export interface StageHeader { groupId: string; badge?: string; badgeBox?: Box; lines: HeaderText[] }
export interface LegendItem { x: number; y: number; label: string; style: 'solid' | 'dashed' | 'dotted'; arrow: 'end' | 'both' | 'none'; color: string }

export interface CleanFlowData {
  text: Record<string, TextLine[]>;
  headers: StageHeader[];
  /** Table column widths by node id. */
  columns: Record<string, number[]>;
  chrome: HeaderText[];
  legend: LegendItem[];
}

const DIR: Record<Side, Pt> = { left: { x: -1, y: 0 }, right: { x: 1, y: 0 }, top: { x: 0, y: -1 }, bottom: { x: 0, y: 1 } };
const STUB = 11;
export const PILL_H = 18;
export const STEP_D = 17;
const width = (t: string, size: number, bold = false) => measureRichLine(t, size, bold).width;

// ───────────────────────────── text ─────────────────────────────

function wrapInto(text: string, size: number, bold: boolean, max: number): string[] {
  return text.split('\n').flatMap((para) => {
    if (hasMathSyntax(para) || width(para, size, bold) <= max) return [para];
    const out: string[] = [];
    for (const word of para.split(' ')) {
      const joined = out.length ? `${out[out.length - 1]} ${word}` : word;
      if (out.length && width(joined, size, bold) <= max) out[out.length - 1] = joined;
      else out.push(word);
    }
    return out;
  });
}

/** Wraps to at most two lines per paragraph by widening the measure instead of truncating. */
function wrap(text: string, size: number, bold: boolean, max: number): string[] {
  const limit = text.split('\n').length + 1;
  let lines = wrapInto(text, size, bold, max);
  for (let m = max + 12; lines.length > limit; m += 12) lines = wrapInto(text, size, bold, m);
  return lines;
}

function nodeLines(n: NodeSpec): TextLine[] {
  const make = (raw: string | undefined, size: number, weight: number, tone: 'label' | 'sub', min: number) =>
    raw ? wrap(raw, size, weight >= 600, GEO.wrap).map((text) => ({
      text, size, weight, tone, height: Math.max(min, measureRichLine(text, size, weight >= 600).height + 1),
    })) : [];
  return [
    ...make(n.label, TYPE.label, 600, 'label', LINE.label),
    ...make(n.sublabel, TYPE.sub, 400, 'sub', LINE.sub),
    ...(n.details ?? []).flatMap((d) => make(d, TYPE.sub, 400, 'sub', LINE.sub)),
  ];
}

export const TABLE = { title: 28, head: 22, row: 21 } as const;
export const strataHeight = (s: { sublabel?: string }) => (s.sublabel ? 38 : 27);

function nodeSize(n: NodeSpec, lines: TextLine[], columns: Record<string, number[]>): { w: number; h: number } {
  const textW = Math.max(0, ...lines.map((l) => width(l.text, l.size, l.weight >= 600)));
  const textH = lines.reduce((s, l) => s + l.height, 0);
  let w = Math.max(GEO.minCard, textW + GEO.cardPadX * 2);
  let h = Math.max(42, textH + GEO.cardPadY * 2);
  if (n.shape === 'circle') {
    const d = Math.max(32, Math.hypot(textW, textH) + 10);
    return { w: d, h: d };
  }
  if (n.kind === 'ellipsis') return { w: 36, h: 22 };
  if (n.kind === 'table' && n.table) {
    const rows = [...(n.table.headers ? [n.table.headers] : []), ...n.table.rows];
    const count = Math.max(...rows.map((r) => r.length));
    const cols = Array.from({ length: count }, (_, c) =>
      Math.max(34, ...rows.map((r, i) => width(r[c] ?? '', TYPE.sub, i === 0 || c === 0) + 20)));
    columns[n.id] = cols;
    w = Math.max(w, cols.reduce((a, b) => a + b, 0));
    h = (lines.length ? textH + 14 : 0) + (n.table.headers ? TABLE.head : 0) + n.table.rows.length * TABLE.row + 2;
  } else if (n.kind === 'strata' && n.strata) {
    w = Math.max(w, ...n.strata.map((s) => Math.max(width(s.label, 11, false), width(s.sublabel ?? '', TYPE.sub)) + GEO.cardPadX * 2));
    h = (lines.length ? textH + 14 : 0) + n.strata.reduce((a, s) => a + strataHeight(s), 0);
  } else if (n.shape === 'cylinder') h += GEO.drumRy * 2;
  return { w: Math.max(w, n.width ?? 0), h: Math.max(h, n.height ?? 0) };
}

// ───────────────────────────── item tree ─────────────────────────────

interface Item {
  id: string;
  node?: NodeSpec;
  group?: GroupSpec;
  children: Item[];
  axis: 'h' | 'v';
  gap: number;
  w: number;
  h: number;
}

const isRigid = (it: Item) => it.node?.shape === 'circle' || it.node?.kind === 'ellipsis';
const leaves = (it: Item): string[] => (it.node ? [it.id] : it.children.flatMap(leaves));

interface Column { group?: GroupSpec; root: Item }

interface Graph {
  spec: DiagramSpec;
  horizontal: boolean;
  nodes: Map<string, NodeSpec>;
  groups: Map<string, GroupSpec>;
  edges: Array<{ index: number; spec: EdgeSpec }>;
  text: Record<string, TextLine[]>;
  /** Shared card width across TB tiers so branches line up vertically. */
  rowCard: number;
}

function buildGraph(spec: DiagramSpec): Graph {
  const nodes = new Map<string, NodeSpec>();
  const groups = new Map<string, GroupSpec>();
  for (const g of spec.groups) if (!groups.has(g.id)) groups.set(g.id, { ...g });
  for (const g of groups.values()) {
    // Unknown parents and parent cycles fall back to top level.
    const seen = new Set([g.id]);
    for (let p = g.parent; p; p = groups.get(p)?.parent) {
      if (seen.has(p) || !groups.has(p)) { delete g.parent; break; }
      seen.add(p);
    }
  }
  for (const n of spec.nodes) {
    if (nodes.has(n.id)) continue;
    const mapped = n.color ?? ownLookup(spec.entityColors, n.label) ?? ownLookup(spec.entityColors, n.id);
    nodes.set(n.id, { ...n, color: mapped, group: n.group && groups.has(n.group) ? n.group : undefined });
  }
  const known = (id: string) => nodes.has(id) || groups.has(id);
  const contains = (outer: string, inner: string) => {
    for (let g = nodes.get(inner)?.group ?? groups.get(inner)?.parent; g; g = groups.get(g)?.parent) if (g === outer) return true;
    return false;
  };
  const text: Record<string, TextLine[]> = Object.create(null);
  for (const n of nodes.values()) text[n.id] = nodeLines(n);
  return {
    spec, nodes, groups, text,
    rowCard: spec.direction === 'TB' || spec.direction === 'BT'
      ? Math.max(0, ...[...nodes.values()].filter((n) => n.shape !== 'circle' && n.kind !== 'ellipsis').map((n) => nodeSize(n, text[n.id], {}).w).filter((w) => w <= 210))
      : 0,
    horizontal: spec.direction === 'LR' || spec.direction === 'RL',
    edges: spec.edges
      .map((e, index) => ({ index, spec: e }))
      .filter(({ spec: e }) => known(e.from) && known(e.to) && !contains(e.from, e.to) && !contains(e.to, e.from)
        && !(e.from === e.to && groups.has(e.from))),
  };
}

/** Columns in flow order: every top-level group owns one, ungrouped nodes share one per rank. */
function buildColumns(g: Graph): { columns: Array<{ group?: GroupSpec; ids: string[] }>; columnOf: Map<string, number> } {
  const unitOf = (id: string): string => {
    let top = g.nodes.get(id)?.group ?? (g.groups.has(id) ? id : undefined);
    while (top && g.groups.get(top)!.parent) top = g.groups.get(top)!.parent;
    return top ?? id;
  };
  const units: string[] = [];
  const filled = new Set([...g.nodes.values()].map((n) => unitOf(n.id)));
  // Units appear in the order the author first mentions them, groups before loose nodes that follow them.
  const firstNode = new Map<string, number>();
  [...g.nodes.values()].forEach((n, i) => { const u = unitOf(n.id); if (!firstNode.has(u)) firstNode.set(u, i); });
  const groupUnits = [...g.groups.values()].filter((x) => !x.parent && filled.has(x.id)).map((x) => x.id);
  const loose = [...g.nodes.values()].filter((n) => !n.group).map((n) => n.id);
  units.push(...groupUnits, ...loose);

  const out = new Map(units.map((u) => [u, new Set<string>()]));
  for (const { spec: e } of g.edges) {
    const a = unitOf(e.from), b = unitOf(e.to);
    if (a !== b && !e.recycle && out.has(a) && out.has(b)) out.get(a)!.add(b);
  }
  // DFS from sources first so the edge that closes a cycle is the one treated as backward.
  const indeg = new Map(units.map((u) => [u, 0]));
  for (const set of out.values()) for (const b of set) indeg.set(b, indeg.get(b)! + 1);
  const state = new Map<string, 1 | 2>();
  const topo: string[] = [];
  const visit = (u: string) => {
    state.set(u, 1);
    for (const v of units) {
      if (!out.get(u)!.has(v)) continue;
      if (state.get(v) === 1) out.get(u)!.delete(v);
      else if (!state.has(v)) visit(v);
    }
    state.set(u, 2);
    topo.push(u);
  };
  for (const u of units) if (!indeg.get(u) && !state.has(u)) visit(u);
  for (const u of units) if (!state.has(u)) visit(u);
  topo.reverse();
  const rank = new Map(units.map((u) => [u, 0]));
  const connected = topo.some((u) => out.get(u)!.size > 0);
  if (!connected) {
    if (groupUnits.length || g.horizontal) units.forEach((u, i) => rank.set(u, i));
  }
  for (const u of topo) for (const v of out.get(u)!) rank.set(v, Math.max(rank.get(v)!, rank.get(u)! + 1));

  const order = [...units].sort((a, b) => rank.get(a)! - rank.get(b)! || units.indexOf(a) - units.indexOf(b));
  const columns: Array<{ group?: GroupSpec; ids: string[]; rank: number }> = [];
  for (const u of order) {
    const group = g.groups.get(u);
    const shared = !group && columns.find((c) => !c.group && c.rank === rank.get(u));
    if (shared) shared.ids.push(u);
    else columns.push({ group, ids: [u], rank: rank.get(u)! });
  }
  const columnOf = new Map<string, number>();
  columns.forEach((c, i) => c.ids.forEach((u) => columnOf.set(u, i)));

  // Barycentre pass keeps branches of loose nodes from crossing.
  const position = new Map<string, number>();
  columns.forEach((c) => {
    if (c.group) { position.set(c.group.id, 0); return; }
    const bary = new Map(c.ids.map((id, i) => {
      const preds = units.filter((u) => out.get(u)!.has(id) && position.has(u)).map((u) => position.get(u)!);
      return [id, preds.length ? preds.reduce((a, b) => a + b, 0) / preds.length : i - (c.ids.length - 1) / 2];
    }));
    const was = [...c.ids];
    c.ids.sort((a, b) => bary.get(a)! - bary.get(b)! || was.indexOf(a) - was.indexOf(b));
    c.ids.forEach((id, i) => position.set(id, i - (c.ids.length - 1) / 2));
  });
  const all = new Map<string, number>();
  for (const id of [...g.nodes.keys(), ...g.groups.keys()]) {
    const col = columnOf.get(unitOf(id));
    if (col !== undefined) all.set(id, col);
  }
  return { columns, columnOf: all };
}

function headerWidth(g: GroupSpec, size: number): number {
  return width(g.label, size, true) + (g.badge ? badgeWidth(g.badge) + 7 : 0) + (g.repeat ? width(g.repeat, TYPE.sub) + 7 : 0);
}
const badgeWidth = (b: string) => Math.ceil(width(b, 9, true) + 11);
const nestedHeader = (g: GroupSpec) => (g.label || g.badge ? 26 : 10);
const NEST_PAD = 10;

function buildItem(g: Graph, id: string, axis: 'h' | 'v', columns: Record<string, number[]>, extra: number): Item {
  const node = g.nodes.get(id);
  if (node) {
    const { w, h } = nodeSize(node, g.text[id], columns);
    return { id, node, children: [], axis, gap: 0, w: Math.ceil(w), h: Math.ceil(h) };
  }
  const group = g.groups.get(id)!;
  const kids = [
    ...[...g.nodes.values()].filter((n) => n.group === id).map((n) => n.id),
    ...[...g.groups.values()].filter((x) => x.parent === id).map((x) => x.id),
  ];
  const dir = group.direction;
  const own = dir ? (dir === 'LR' || dir === 'RL' ? 'h' : 'v') : axis;
  const it = container(g, id, kids, own, columns, extra);
  it.group = group;
  if (group.parent) {
    it.w = Math.max(it.w + NEST_PAD * 2, headerWidth(group, 10.5) + NEST_PAD * 2);
    it.h += nestedHeader(group) + NEST_PAD;
  }
  return it;
}

function container(g: Graph, id: string, kids: string[], axis: 'h' | 'v', columns: Record<string, number[]>, extra: number): Item {
  const children = kids.map((k) => buildItem(g, k, axis === 'h' && g.groups.has(k) ? 'v' : axis, columns, extra))
    .filter((c) => c.node || c.children.length);
  const owner = new Map(children.flatMap((c) => [[c.id, c.id] as const, ...leaves(c).map((l) => [l, c.id] as const)]));
  let gap = 18;
  for (const { spec: e } of g.edges) {
    const a = owner.get(e.from), b = owner.get(e.to);
    if (!a || !b) continue;
    const adjacent = Math.abs(children.findIndex((c) => c.id === a) - children.findIndex((c) => c.id === b)) <= 1;
    if (!adjacent) { gap = Math.max(gap, 24); continue; }
    const along = axis === 'h' ? unitWidth(e) + 34 : PILL_H + 32;
    gap = Math.max(gap, e.label || e.step !== undefined ? along : 32);
  }
  gap = Math.max(gap, g.spec.spacing?.node ?? 0) + extra;
  // Cards in a row share one width and one height so the tier reads as a grid.
  if (axis === 'h') {
    const cards = children.filter((c) => c.node && !isRigid(c));
    const w = Math.max(g.rowCard, ...cards.filter((c) => c.w <= 210).map((c) => c.w));
    for (const c of cards) c.w = Math.max(c.w, w);
  }
  const sum = (f: (c: Item) => number) => children.reduce((s, c) => s + f(c), 0) + gap * Math.max(0, children.length - 1);
  const max = (f: (c: Item) => number) => Math.max(0, ...children.map(f));
  return {
    id, children, axis, gap,
    w: axis === 'v' ? max((c) => c.w) : sum((c) => c.w),
    h: axis === 'v' ? sum((c) => c.h) : max((c) => c.h),
  };
}

interface Placed { nodes: Map<string, Box>; groups: Map<string, Box & { depth: number }> }

function place(it: Item, x: number, y: number, w: number, h: number, depth: number, out: Placed): void {
  if (it.node) {
    const rigid = isRigid(it);
    const bw = rigid ? it.w : w, bh = rigid ? it.h : h;
    out.nodes.set(it.id, { x: x + (w - bw) / 2, y: y + (h - bh) / 2, width: bw, height: bh });
    return;
  }
  if (it.group?.parent) {
    out.groups.set(it.id, { x, y, width: w, height: h, depth });
    const top = nestedHeader(it.group);
    x += NEST_PAD; y += top; w -= NEST_PAD * 2; h -= top + NEST_PAD;
  }
  if (it.axis === 'v') {
    const total = it.children.reduce((s, c) => s + c.h, 0) + it.gap * (it.children.length - 1);
    let cy = y + Math.max(0, (h - total) / 2);
    for (const c of it.children) { place(c, x, cy, w, c.h, depth + 1, out); cy += c.h + it.gap; }
  } else {
    const total = it.children.reduce((s, c) => s + c.w, 0) + it.gap * (it.children.length - 1);
    let cx = x + Math.max(0, (w - total) / 2);
    const tallest = Math.max(...it.children.map((c) => c.h));
    for (const c of it.children) { place(c, cx, y + (h - tallest) / 2, c.w, tallest, depth + 1, out); cx += c.w + it.gap; }
  }
}

// ───────────────────────────── routing ─────────────────────────────

/** Width of a label pill plus its optional step badge. */
export function unitWidth(e: EdgeSpec): number {
  const pill = e.label ? Math.ceil(width(e.label, TYPE.edge) * 1.03 + 16) : 0;
  const step = e.step !== undefined ? Math.max(STEP_D, Math.ceil(width(String(e.step), TYPE.step, true) + 9)) : 0;
  return pill + step + (pill && step ? 3 : 0);
}

interface Used { a: Pt; b: Pt; from: string; to: string }
interface Route {
  index: number;
  spec: EdgeSpec;
  back: boolean;
  fromSide: Side;
  toSide: Side;
  fromKey: string;
  toKey: string;
  start: Pt;
  end: Pt;
  points: Pt[];
  ends: Set<string>;
}

const inflate = (b: Box, m: number): Box => ({ x: b.x - m, y: b.y - m, width: b.width + m * 2, height: b.height + m * 2 });
const overlaps = (a: Box, b: Box, m = 0) =>
  a.x - m < b.x + b.width && a.x + a.width + m > b.x && a.y - m < b.y + b.height && a.y + a.height + m > b.y;
const segmentBox = (a: Pt, b: Pt): Box =>
  ({ x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), width: Math.abs(a.x - b.x), height: Math.abs(a.y - b.y) });

export function simplify(pts: Pt[]): Pt[] {
  const out: Pt[] = [];
  for (const p of pts) {
    const last = out[out.length - 1];
    if (last && Math.abs(last.x - p.x) < 0.01 && Math.abs(last.y - p.y) < 0.01) continue;
    const prev = out[out.length - 2];
    if (prev && last && ((Math.abs(prev.x - last.x) < 0.01 && Math.abs(last.x - p.x) < 0.01)
      || (Math.abs(prev.y - last.y) < 0.01 && Math.abs(last.y - p.y) < 0.01))) out[out.length - 1] = p;
    else out.push(p);
  }
  return out;
}

class Heap {
  private a: Array<[number, number, number]> = [];
  private seq = 0;
  get size() { return this.a.length; }
  private less(i: number, j: number) { return this.a[i][0] < this.a[j][0] || (this.a[i][0] === this.a[j][0] && this.a[i][1] < this.a[j][1]); }
  private swap(i: number, j: number) { [this.a[i], this.a[j]] = [this.a[j], this.a[i]]; }
  push(cost: number, value: number) {
    this.a.push([cost, this.seq++, value]);
    for (let i = this.a.length - 1; i > 0;) { const p = (i - 1) >> 1; if (!this.less(i, p)) break; this.swap(i, p); i = p; }
  }
  pop(): [number, number] {
    const top = this.a[0], last = this.a.pop()!;
    if (this.a.length) {
      this.a[0] = last;
      for (let i = 0; ;) {
        const l = i * 2 + 1, r = l + 1;
        let m = i;
        if (l < this.a.length && this.less(l, m)) m = l;
        if (r < this.a.length && this.less(r, m)) m = r;
        if (m === i) break;
        this.swap(i, m); i = m;
      }
    }
    return [top[0], top[2]];
  }
}

interface Field {
  horizontal: boolean;
  xs: number[];
  ys: number[];
  obstacles: Box[];
  roomy: Array<{ id: string; box: Box }>;
  headers: Box[];
  groups: Array<{ id: string; box: Box }>;
  /** Centres of the gaps between stages along the flow axis. */
  lanes: Array<{ lo: number; hi: number }>;
  used: Used[];
}

const range = (a: number, b: number) => (a < b ? [a, b] : [b, a]);

function moveCost(f: Field, a: Pt, b: Pt, r: Route, inside: (id: string) => boolean): number {
  const vertical = a.x === b.x;
  const len = Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
  const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  const box = segmentBox(a, b);
  let cost = len;
  for (const o of f.obstacles) if (overlaps(box, o, -0.05)) cost += 4000;
  // Squeezing a wire between unrelated cards is legal but hard to follow.
  for (const o of f.roomy) if (!r.ends.has(o.id) && overlaps(box, o.box, -0.05)) cost += len * 0.8;
  for (const h of f.headers) if (overlaps(box, h)) cost += 260;
  const across = vertical === f.horizontal;
  for (const g of f.groups) {
    const b2 = g.box;
    if (mid.x > b2.x && mid.x < b2.x + b2.width && mid.y > b2.y && mid.y < b2.y + b2.height) {
      cost += inside(g.id) ? (across ? len * 0.6 : 0) : len * 1.6;
    }
    const near = vertical
      ? mid.y > b2.y && mid.y < b2.y + b2.height && Math.min(Math.abs(a.x - b2.x), Math.abs(a.x - b2.x - b2.width)) < 5
      : mid.x > b2.x && mid.x < b2.x + b2.width && Math.min(Math.abs(a.y - b2.y), Math.abs(a.y - b2.y - b2.height)) < 5;
    if (near) cost += len * 1.5;
  }
  if (across) {
    const c = f.horizontal ? a.x : a.y;
    const lane = f.lanes.find((l) => c > l.lo && c < l.hi);
    if (lane) cost += len * 0.012 * Math.abs(c - (lane.lo + lane.hi) / 2);
  }
  for (const u of f.used) {
    const uVert = u.a.x === u.b.x;
    const shared = u.from === r.fromKey || u.to === r.toKey;
    if (uVert !== vertical) {
      const c = vertical ? a.x : a.y, k = vertical ? u.a.y : u.a.x;
      const [s0, s1] = vertical ? range(u.a.x, u.b.x) : range(u.a.y, u.b.y);
      const [m0, m1] = vertical ? range(a.y, b.y) : range(a.x, b.x);
      if (c > s0 - 1 && c < s1 + 1 && k > m0 && k <= m1) cost += shared ? 0 : 30;
      continue;
    }
    const gap = Math.abs(vertical ? a.x - u.a.x : a.y - u.a.y);
    if (gap >= 8) continue;
    const [m0, m1] = vertical ? range(a.y, b.y) : range(a.x, b.x);
    const [s0, s1] = vertical ? range(u.a.y, u.b.y) : range(u.a.x, u.b.x);
    const shareLen = Math.min(m1, s1) - Math.max(m0, s0);
    if (shareLen <= 0.05) continue;
    if (gap < 0.5) cost += shared ? -shareLen * 0.5 : 300 + shareLen * 20;
    else cost += shareLen * (shared ? 4 : 6);
  }
  return Math.max(cost, len * 0.3);
}

/** Dijkstra over the sparse line grid; state = (x index, y index, heading). */
function search(f: Field, r: Route, inside: (id: string) => boolean): Pt[] {
  const s = { x: r.start.x + DIR[r.fromSide].x * STUB, y: r.start.y + DIR[r.fromSide].y * STUB };
  const e = { x: r.end.x + DIR[r.toSide].x * STUB, y: r.end.y + DIR[r.toSide].y * STUB };
  const uniq = (list: number[]) => [...new Set(list.map((v) => Math.round(v * 100) / 100))].sort((a, b) => a - b);
  const round = (p: Pt) => ({ x: Math.round(p.x * 100) / 100, y: Math.round(p.y * 100) / 100 });
  const [S, E] = [round(s), round(e)];
  const xs = uniq([...f.xs, S.x, E.x]), ys = uniq([...f.ys, S.y, E.y]);
  const heads: Side[] = ['right', 'bottom', 'left', 'top'];
  const nx = xs.length, ny = ys.length;
  const key = (i: number, j: number, d: number) => (j * nx + i) * 4 + d;
  const dist = new Float64Array(nx * ny * 4).fill(Infinity);
  const prev = new Int32Array(nx * ny * 4).fill(-1);
  const heap = new Heap();
  const s0 = key(xs.indexOf(S.x), ys.indexOf(S.y), heads.indexOf(r.fromSide));
  const goalHead = (heads.indexOf(r.toSide) + 2) % 4;
  const goal = [xs.indexOf(E.x), ys.indexOf(E.y)];
  dist[s0] = 0;
  heap.push(0, s0);
  let found = -1;
  const memo = new Map<number, number>();
  while (heap.size) {
    const [cost, k] = heap.pop();
    if (cost > dist[k]) continue;
    const d = k % 4, cell = (k - d) / 4, i = cell % nx, j = (cell - i) / nx;
    if (i === goal[0] && j === goal[1] && d === goalHead) { found = k; break; }
    for (let nd = 0; nd < 4; nd++) {
      if ((nd + 2) % 4 === d) continue;
      if (nd !== d) {
        const nk = key(i, j, nd), nc = cost + 42;
        if (nc < dist[nk]) { dist[nk] = nc; prev[nk] = k; heap.push(nc, nk); }
        continue;
      }
      const v = DIR[heads[nd]];
      const ni = i + v.x, nj = j + v.y;
      if (ni < 0 || nj < 0 || ni >= nx || nj >= ny) continue;
      const cellKey = Math.min(j * nx + i, nj * nx + ni) * 2 + (v.x ? 0 : 1);
      let step = memo.get(cellKey);
      if (step === undefined) {
        step = moveCost(f, { x: xs[i], y: ys[j] }, { x: xs[ni], y: ys[nj] }, r, inside);
        memo.set(cellKey, step);
      }
      const nk = key(ni, nj, nd), nc = cost + step;
      if (nc < dist[nk]) { dist[nk] = nc; prev[nk] = k; heap.push(nc, nk); }
    }
  }
  const pts: Pt[] = [];
  for (let k = found; k >= 0; k = prev[k]) {
    const cell = (k - (k % 4)) / 4, i = cell % nx;
    pts.push({ x: xs[i], y: ys[(cell - i) / nx] });
  }
  pts.reverse();
  return simplify([r.start, ...(pts.length ? pts : [S, { x: E.x, y: S.y }, E]), r.end]);
}

/** Drum lids curve away from their bounding box, so vertical wires must follow the ellipse. */
function portPoint(b: Box, side: Side, off: number, drum: boolean): Pt {
  const cx = b.x + b.width / 2 + (side === 'top' || side === 'bottom' ? off : 0);
  const cy = b.y + b.height / 2 + (side === 'left' || side === 'right' ? off : 0);
  const t = drum ? Math.min(1, Math.abs(off) / (b.width / 2)) : 0;
  const drop = drum ? GEO.drumRy * (1 - Math.sqrt(1 - t * t)) : 0;
  if (side === 'left') return { x: b.x, y: cy };
  if (side === 'right') return { x: b.x + b.width, y: cy };
  return side === 'top' ? { x: cx, y: b.y + drop } : { x: cx, y: b.y + b.height - drop };
}

function routeAll(
  g: Graph, placed: Placed, columnOf: Map<string, number>, stages: Box[], headers: Box[], reversed: boolean
): PositionedEdge[] {
  const H = g.horizontal;
  const boxOf = (id: string): Box => placed.nodes.get(id) ?? placed.groups.get(id)!;
  const [ahead, behind]: [Side, Side] = H ? (reversed ? ['left', 'right'] : ['right', 'left']) : (reversed ? ['top', 'bottom'] : ['bottom', 'top']);
  const outer: Side = H ? 'bottom' : 'right';
  const cross0 = (b: Box) => (H ? b.y : b.x), cross1 = (b: Box) => (H ? b.y + b.height : b.x + b.width);
  const main0 = (b: Box) => (H ? b.x : b.y), main1 = (b: Box) => (H ? b.x + b.width : b.y + b.height);
  const mid = (b: Box): Pt => ({ x: b.x + b.width / 2, y: b.y + b.height / 2 });
  const nodeBoxes = [...placed.nodes.entries()];
  const span = (a0: number, a1: number, b0: number, b1: number) => Math.min(a1, b1) - Math.max(a0, b0);
  const edgeOfField = Math.max(...stages.map(cross1), ...nodeBoxes.map(([, b]) => cross1(b)));

  // A node can leave straight through the outer side when nothing in its stage is in the way.
  const isOutermost = (id: string) => {
    const b = boxOf(id);
    return !nodeBoxes.some(([o, n]) => o !== id && columnOf.get(o) === columnOf.get(id)
      && cross0(n) >= cross1(b) - 1 && span(main0(n), main1(n), main0(b), main1(b)) > 0);
  };

  const sidesFor = (e: EdgeSpec): { back: boolean; from: Side; to: Side } => {
    const a = boxOf(e.from), b = boxOf(e.to);
    const ca = columnOf.get(e.from) ?? 0, cb = columnOf.get(e.to) ?? 0;
    if (e.from === e.to) return { back: false, from: 'right', to: 'top' };
    if (ca !== cb) {
      if (cb > ca && !e.recycle) return { back: false, from: ahead, to: behind };
      return { back: true, from: isOutermost(e.from) ? outer : ahead, to: isOutermost(e.to) ? outer : behind };
    }
    const down = a.y + a.height <= b.y, up = b.y + b.height <= a.y;
    const right = a.x + a.width <= b.x, left = b.x + b.width <= a.x;
    const twin = g.edges.some(({ spec: o }) => o.from === e.to && o.to === e.from);
    const blocked = nodeBoxes.some(([id, n]) => id !== e.from && id !== e.to && overlaps(n, segmentBox(mid(a), mid(b))));
    if (down || up) {
      if (blocked || e.recycle || (up && twin)) { const s: Side = up || e.recycle ? 'left' : 'right'; return { back: false, from: s, to: s }; }
      return down ? { back: false, from: 'bottom', to: 'top' } : { back: false, from: 'top', to: 'bottom' };
    }
    if (blocked || e.recycle || (left && twin)) { const s: Side = left || e.recycle ? 'bottom' : 'top'; return { back: false, from: s, to: s }; }
    return right || !left ? { back: false, from: 'right', to: 'left' } : { back: false, from: 'left', to: 'right' };
  };

  // Ports: wires leaving one side in the same ink share a trunk; everything else is spread evenly.
  interface Port { key: string; id: string; side: Side; members: Array<{ route: Route; end: 'from' | 'to' }>; off: number }
  const ports = new Map<string, Port>();
  const validEdges = g.edges.filter(
    ({ spec }) =>
      (placed.nodes.has(spec.from) || placed.groups.has(spec.from)) &&
      (placed.nodes.has(spec.to) || placed.groups.has(spec.to))
  );
  const routes: Route[] = validEdges.map(({ index, spec }) => {
    const s = sidesFor(spec);
    const fromSide = spec.fromSide && spec.fromSide !== 'auto' ? spec.fromSide : s.from;
    const toSide = spec.toSide && spec.toSide !== 'auto' ? spec.toSide : s.to;
    const custom = fromSide !== s.from || toSide !== s.to;
    // A labelled wire that skips stages keeps its own port, otherwise its pill would seem to name the whole trunk.
    const skips = Boolean(spec.label) && Math.abs((columnOf.get(spec.from) ?? 0) - (columnOf.get(spec.to) ?? 0)) > 1;
    const ink = [wireColor(spec.role), spec.dashed || spec.recycle ? 'dashed' : spec.style, s.back ? 'back' : '', spec.arrow === 'both' || skips ? `own${index}` : ''].join('|');
    const r: Route = {
      index, spec, back: s.back && !custom, fromSide, toSide,
      fromKey: `${spec.from}|${fromSide}|out|${ink}`, toKey: `${spec.to}|${toSide}|in|${ink}`,
      start: { x: 0, y: 0 }, end: { x: 0, y: 0 }, points: [], ends: new Set([spec.from, spec.to]),
    };
    for (const [key, id, side, end] of [[r.fromKey, spec.from, fromSide, 'from'], [r.toKey, spec.to, toSide, 'to']] as const) {
      const p = ports.get(key) ?? { key, id, side, members: [], off: 0 };
      p.members.push({ route: r, end });
      ports.set(key, p);
    }
    return r;
  });
  const isCircle = (id: string) => g.nodes.get(id)?.shape === 'circle';
  const vertical = (s: Side) => s === 'top' || s === 'bottom';
  const bySide = new Map<string, Port[]>();
  for (const p of ports.values()) {
    const k = `${p.id}|${p.side}`;
    bySide.set(k, [...(bySide.get(k) ?? []), p]);
  }
  for (const list of bySide.values()) {
    const aim = (p: Port) => p.members.reduce((s, m) => {
      const o = mid(boxOf(m.end === 'from' ? m.route.spec.to : m.route.spec.from));
      // Return wires dive to the outer channel, so they take the outermost slot.
      if (m.route.back) return s + 1e5;
      return s + (vertical(p.side) ? o.x : o.y);
    }, 0) / p.members.length;
    const aims = new Map(list.map((p) => [p, aim(p)]));
    list.sort((a, b) => aims.get(a)! - aims.get(b)! || (a.key < b.key ? -1 : 1));
    const b = boxOf(list[0].id);
    const room = (vertical(list[0].side) ? b.width : b.height) - 22;
    const step = isCircle(list[0].id) ? 0 : Math.min(vertical(list[0].side) ? 24 : 14, room / Math.max(1, list.length - 1));
    list.forEach((p, i) => (p.off = (i - (list.length - 1) / 2) * step));
  }
  const at = (p: Port) => portPoint(boxOf(p.id), p.side, p.off, g.nodes.get(p.id)?.shape === 'cylinder');

  // Slide lone ports so nearly aligned cards connect with a perfectly straight wire.
  const settled = new Set<string>();
  for (const r of routes) {
    if (r.back || r.spec.from === r.spec.to) continue;
    const pa = ports.get(r.fromKey)!, pb = ports.get(r.toKey)!;
    if (DIR[pa.side].x !== -DIR[pb.side].x || DIR[pa.side].y !== -DIR[pb.side].y) continue;
    const v = vertical(pa.side);
    const delta = v ? at(pb).x - at(pa).x : at(pb).y - at(pa).y;
    if (Math.abs(delta) < 0.01) { settled.add(`${pa.id}|${pa.side}`).add(`${pb.id}|${pb.side}`); continue; }
    const free = (p: Port) => p.members.length === 1 && bySide.get(`${p.id}|${p.side}`)!.length === 1 && !isCircle(p.id);
    const slack = (p: Port) => (v ? boxOf(p.id).width : boxOf(p.id).height) / 2 - 13;
    const options = [{ p: pb, off: pb.off - delta }, { p: pa, off: pa.off + delta }]
      .filter(({ p, off }) => free(p) && Math.abs(off) <= slack(p))
      .sort((m, n) => Math.abs(m.off) / slack(m.p) - Math.abs(n.off) / slack(n.p));
    if (options.length) { options[0].p.off = options[0].off; settled.add(`${pa.id}|${pa.side}`).add(`${pb.id}|${pb.side}`); continue; }
    // A shared side can still slide as a whole when none of its wires has been straightened yet.
    for (const [p, by] of [[pb, -delta], [pa, delta]] as const) {
      const side = `${p.id}|${p.side}`, list = bySide.get(side)!;
      if (Math.abs(delta) > 16 || settled.has(side) || isCircle(p.id) || list.some((q) => Math.abs(q.off + by) > slack(p) + 7)) continue;
      for (const q of list) q.off += by;
      settled.add(`${pa.id}|${pa.side}`).add(`${pb.id}|${pb.side}`);
      break;
    }
  }
  for (const r of routes) { r.start = at(ports.get(r.fromKey)!); r.end = at(ports.get(r.toKey)!); }

  // Grid lines: gap lanes, card clearances and perimeter lanes.
  const xs: number[] = [], ys: number[] = [];
  const along = H ? xs : ys, crossLines = H ? ys : xs;
  const sorted = [...stages].sort((a, b) => main0(a) - main0(b));
  const lanes = sorted.slice(1).map((s, i) => ({ lo: main1(sorted[i]), hi: main0(s) }));
  for (const l of lanes) {
    const c = (l.lo + l.hi) / 2;
    for (let d = 0; c + d < l.hi - 5; d += 9) along.push(c + d, c - d);
  }
  const first = main0(sorted[0]), last = main1(sorted[sorted.length - 1]);
  const near = Math.min(...stages.map(cross0));
  for (let k = 0; k < 4; k++) {
    along.push(first - 12 - k * 9, last + 12 + k * 9);
    // The far side belongs to return arcs whenever there are any.
    crossLines.push(near - 20 - k * 9);
    if (!routes.some((r) => r.back)) crossLines.push(edgeOfField + 20 + k * 9);
  }
  for (const [, b] of nodeBoxes) {
    xs.push(b.x - STUB, b.x + b.width + STUB);
    ys.push(b.y - STUB, b.y + b.height + STUB);
  }
  for (const [id, b] of placed.groups) {
    if (!g.groups.get(id)?.parent) continue;
    xs.push(b.x - 8, b.x + b.width + 8);
    ys.push(b.y - 8, b.y + b.height + 8);
  }
  const field: Field = {
    horizontal: H, xs, ys, lanes, headers, used: [],
    obstacles: nodeBoxes.map(([, b]) => inflate(b, 7)),
    roomy: nodeBoxes.map(([id, b]) => ({ id, box: inflate(b, 16) })),
    groups: [...placed.groups].map(([id, box]) => ({ id, box })),
  };
  const commit = (r: Route) => {
    for (let i = 1; i < r.points.length; i++) field.used.push({ a: r.points[i - 1], b: r.points[i], from: r.fromKey, to: r.toKey });
  };

  // Return wires: nested arcs in a channel outside the pipeline, shortest span innermost.
  const backs = routes.filter((r) => r.back);
  const reach = (r: Route) => Math.abs((H ? r.start.x - r.end.x : r.start.y - r.end.y));
  backs.sort((a, b) => reach(a) - reach(b) || a.index - b.index);
  const detour = new Set<Route>();
  let channel = edgeOfField;
  const legUse = new Map<string, number>();
  const pack = (m: number, c: number): Pt => (H ? { x: m, y: c } : { x: c, y: m });
  for (const r of backs) {
    const half = H ? PILL_H / 2 : unitWidth(r.spec) / 2;
    const labelled = Boolean(r.spec.label || r.spec.step !== undefined);
    channel += labelled ? Math.max(24, half + 12) : 24;
    const leg = (p: Pt, side: Side, col: number): Pt[] => {
      const m = H ? p.x : p.y;
      if (side === outer) return [p, pack(m, channel)];
      const sign = H ? DIR[side].x : DIR[side].y;
      const stage = stages[col];
      const k = `${col}|${side}`;
      const n = legUse.get(k) ?? 0;
      legUse.set(k, n + 1);
      const lane = (sign > 0 ? main1(stage) : main0(stage)) + sign * (12 + n * 8);
      return [p, H ? { x: lane, y: p.y } : { x: p.x, y: lane }, pack(lane, channel)];
    };
    r.points = simplify([
      ...leg(r.start, r.fromSide, columnOf.get(r.spec.from) ?? 0),
      ...leg(r.end, r.toSide, columnOf.get(r.spec.to) ?? 0).reverse(),
    ]);
    crossLines.push(channel);
    if (labelled) channel += Math.max(0, half - 6);
    // A leg boxed in by neighbours (nested rows) is handed to the general router instead.
    const blocked = nodeBoxes.some(([id, b]) => r.points.some((p, i) => i > 0
      && overlaps(segmentBox(r.points[i - 1], p), r.ends.has(id) ? inflate(b, -14) : inflate(b, 3))));
    if (blocked) detour.add(r);
    else commit(r);
  }

  const insideOf = (r: Route) => {
    const set = new Set<string>();
    for (const id of [r.spec.from, r.spec.to]) {
      for (let k: string | undefined = g.nodes.get(id)?.group ?? id; k; k = g.groups.get(k)?.parent) set.add(k);
    }
    return (id: string) => set.has(id);
  };
  const direct = (r: Route) => Math.abs(r.start.x - r.end.x) + Math.abs(r.start.y - r.end.y);
  const bent = (r: Route) => (Math.min(Math.abs(r.start.x - r.end.x), Math.abs(r.start.y - r.end.y)) < 0.5 ? 0 : 1);
  for (const r of routes.filter((x) => !x.back || detour.has(x)).sort((a, b) => bent(a) - bent(b) || direct(a) - direct(b) || a.index - b.index)) {
    r.points = search(field, r, insideOf(r));
    commit(r);
  }

  return routes.map((r) => ({
    index: r.index, id: r.spec.id ?? `e${r.index}`, points: r.points, fromSide: r.fromSide, toSide: r.toSide,
    spec: { ...r.spec, dashed: r.spec.dashed || r.spec.recycle || r.back },
  }));
}

// ───────────────────────────── labels ─────────────────────────────

/** Places every pill on the clearest stretch of its own wire; `touches` counts pills that still cover another wire. */
function placeLabels(edges: PositionedEdge[], nodes: Box[], headers: Box[], groups: Box[], outerSide: Side): { conflicts: number; touches: number } {
  const placed: Box[] = [];
  let conflicts = 0, touches = 0;
  const todo = edges.filter((e) => e.spec.label || e.spec.step !== undefined)
    .sort((a, b) => unitWidth(b.spec) - unitWidth(a.spec) || a.index - b.index);
  for (const e of todo) {
    const w = unitWidth(e.spec), h = PILL_H;
    const twins = todo.filter((o) => o.spec.from === e.spec.from && o.spec.to === e.spec.to);
    const ideal = (twins.indexOf(e) + 1) / (twins.length + 1);
    const extreme = Math.max(...e.points.map((q) => (outerSide === 'bottom' ? q.y : q.x)));
    let best: Box | undefined, bestCost = Infinity, bestTouch = 0;
    const n = e.points.length;
    for (let i = 1; i < n; i++) {
      const a = e.points[i - 1], b = e.points[i];
      const horizontal = Math.abs(a.y - b.y) < 0.01;
      const len = Math.hypot(b.x - a.x, b.y - a.y);
      if (len < 10) continue;
      const need = (horizontal ? w : h) / 2;
      for (const t of [0.5, 0.45, 0.55, 0.4, 0.6, 0.34, 0.66, 0.28, 0.72, 0.22, 0.78, 0.16, 0.84]) {
        for (const off of [0, 1, -1, 2, -2]) {
          const depth = horizontal ? h : w;
          const shift = Math.sign(off) * (Math.abs(off) === 2 ? depth * 1.5 + 8 : off ? depth / 2 + 6 : 0);
          const c = { x: a.x + (b.x - a.x) * t + (horizontal ? 0 : shift), y: a.y + (b.y - a.y) * t + (horizontal ? shift : 0) };
          const box = { x: c.x - w / 2, y: c.y - h / 2, width: w, height: h };
          let cost = Math.abs(t - ideal) * 30 + Math.abs(off) * 130 - Math.min(len, 160) * 0.12;
          // A return arc is named on its outer run.
          if (e.spec.dashed && n > 3 && Math.abs((outerSide === 'bottom' ? a.y : a.x) - extreme) + Math.abs((outerSide === 'bottom' ? b.y : b.x) - extreme) > 1) cost += 25;
          // Keep arrowheads and corners visible on either side of the pill.
          const before = len * t - need - (i === 1 ? 6 : 10), after = len * (1 - t) - need - (i === n - 1 ? 14 : 10);
          if (before < 0) cost += 14 - before * 2;
          if (after < 0) cost += 40 - after * 7;
          for (const o of nodes) if (overlaps(box, o, 3)) cost += 1000;
          for (const o of placed) if (overlaps(box, o, 3)) cost += 1000;
          for (const o of headers) if (overlaps(box, o, 2)) cost += 400;
          for (const g of groups) {
            const inner = { x: g.x + 1, y: g.y + 1, width: g.width - 2, height: g.height - 2 };
            const within = box.x >= g.x && box.y >= g.y && box.x + w <= g.x + g.width && box.y + h <= g.y + g.height;
            if (overlaps(box, g) && !(within && overlaps(box, inner))) cost += 12;
          }
          let touch = after < -3 || off ? 1 : 0;
          for (const o of edges) {
            if (o === e || twins.includes(o)) continue;
            for (let k = 1; k < o.points.length; k++) {
              const wire = segmentBox(o.points[k - 1], o.points[k]);
              // Leave room for a bridge along this wire; trunk siblings never bridge and only need daylight.
              const sibling = o.spec.from === e.spec.from || o.spec.to === e.spec.to;
              const ahead = sibling ? 3 : 9;
              const [mx, my] = horizontal ? [ahead, 3] : [3, ahead];
              if (overlaps(wire, { x: box.x - mx, y: box.y - my, width: w + mx * 2, height: h + my * 2 })) { cost += 110; touch++; break; }
            }
          }
          if (cost < bestCost) { bestCost = cost; best = box; bestTouch = touch; }
        }
      }
    }
    if (!best) continue;
    if (bestCost >= 900) conflicts++;
    if (bestTouch) touches++;
    e.labelBox = best;
    placed.push(best);
  }
  return { conflicts, touches };
}

// ───────────────────────────── assembly ─────────────────────────────

interface Attempt { placed: Placed; edges: PositionedEdge[]; headers: StageHeader[]; columns: Record<string, number[]>; /** 100 per collision plus 1 per pill that covers a foreign wire. */ issues: number }

function attemptLayout(g: Graph, round: number): Attempt {
  const H = g.horizontal;
  const { columns: plan, columnOf } = buildColumns(g);
  const tableColumns: Record<string, number[]> = Object.create(null);
  const cross = H ? 'v' : 'h';
  const cols: Column[] = plan.map((c) => ({
    group: c.group,
    root: c.group ? buildItem(g, c.group.id, cross, tableColumns, round * 8) : container(g, '', c.ids, cross, tableColumns, round * 8),
  }));
  const pad = (c: Column) => (c.group ? Math.max(12, c.group.padding ?? GEO.stagePad) : 0);
  const titled = cols.some((c) => c.group && (c.group.label || c.group.badge));

  // One gap everywhere; it only opens past the default when a pill between neighbours needs the room.
  let gap = Math.max(28, g.spec.spacing?.layer ?? (cols.some((c) => c.group) ? GEO.stageGap : GEO.freeGap));
  for (const { spec: e } of g.edges) {
    const a = columnOf.get(e.from) ?? 0, b = columnOf.get(e.to) ?? 0;
    if (b - a !== 1 || e.recycle || !(e.label || e.step !== undefined)) continue;
    gap = Math.max(gap, H ? Math.max(unitWidth(e) + 8, unitWidth(e) + 40 - pad(cols[a]) - pad(cols[b])) : PILL_H + 40 - pad(cols[a]) - pad(cols[b]));
  }
  gap += round * 14;

  // TB tiers carry their titles in a left gutter so wires entering from above never cross them.
  const gutterLines = new Map<Column, string[]>();
  let gutter = 0;
  if (!H && titled) {
    for (const c of cols) {
      if (!c.group) continue;
      const lines = c.group.label ? wrap(c.group.label, TYPE.stage, true, 112) : [];
      gutterLines.set(c, lines);
      gutter = Math.max(gutter, ...lines.map((l) => width(l, TYPE.stage, true) + (c.group!.badge ? badgeWidth(c.group!.badge) + 7 : 0)),
        c.group.repeat ? width(c.group.repeat, TYPE.sub) : 0);
    }
    gutter += 20;
  }
  const headH = H && titled ? GEO.headerH : 0;
  const innerCross = Math.max(...cols.map((c) => (H ? c.root.h : c.root.w)));
  const topPad = Math.max(...cols.map(pad));

  // Centre each stack, then slide it within its slack toward the cards it talks to.
  const placed: Placed = { nodes: new Map(), groups: new Map() };
  const order = g.spec.direction === 'RL' || g.spec.direction === 'BT' ? cols.map((_, i) => cols.length - 1 - i) : cols.map((_, i) => i);
  const stages: Box[] = [];
  let cursor = 0;
  for (const i of order) {
    const c = cols[i], p = pad(c);
    if (H) {
      const inner = Math.max(c.root.w, c.group ? headerWidth(c.group, TYPE.stage) : 0);
      stages[i] = { x: cursor, y: 0, width: inner + p * 2, height: headH + topPad * (headH ? 1 : 2) + innerCross };
      cursor += stages[i].width + gap;
    } else {
      stages[i] = { x: 0, y: cursor, width: gutter + innerCross + topPad * 2, height: c.root.h + p * 2 };
      cursor += stages[i].height + gap;
    }
  }
  const center = (id: string) => {
    const b = placed.nodes.get(id) ?? placed.groups.get(id);
    return b && (H ? b.y + b.height / 2 : b.x + b.width / 2);
  };
  const put = (i: number, shift: number) => {
    const c = cols[i], s = stages[i], p = pad(c);
    if (c.group) placed.groups.set(c.group.id, { ...s, depth: 0 });
    const slack = innerCross - (H ? c.root.h : c.root.w);
    const off = slack / 2 + Math.max(-slack / 2, Math.min(slack / 2, shift));
    if (H) place(c.root, s.x + p, (headH || topPad) + off, s.width - p * 2, c.root.h, 0, placed);
    else place(c.root, topPad + gutter + off, s.y + p, c.root.w, c.root.h, 0, placed);
  };
  const anchor = cols.reduce((m, c, i) => ((H ? c.root.h : c.root.w) > (H ? cols[m].root.h : cols[m].root.w) ? i : m), 0);
  const visit = [anchor, ...cols.map((_, i) => i).filter((i) => i > anchor), ...cols.map((_, i) => i).filter((i) => i < anchor).reverse()];
  const done = new Set<number>();
  for (const i of visit) {
    put(i, 0);
    const deltas = g.edges.flatMap(({ spec: e }) => {
      const a = columnOf.get(e.from)!, b = columnOf.get(e.to)!;
      if (a === b || e.recycle || Math.abs(a - b) !== 1) return [];
      if (a === i && done.has(b)) return [center(e.to)! - center(e.from)!];
      if (b === i && done.has(a)) return [center(e.from)! - center(e.to)!];
      return [];
    }).sort((m, n) => m - n);
    if (deltas.length) {
      const mid = deltas.length >> 1;
      put(i, deltas.length % 2 ? deltas[mid] : (deltas[mid - 1] + deltas[mid]) / 2);
    }
    done.add(i);
  }

  // Stage and nested titles
  const headers: StageHeader[] = [];
  const headerBoxes: Box[] = [];
  const title = (spec: GroupSpec, lines: string[], x: number, cy: number, size: number, stacked: boolean) => {
    const bw = spec.badge ? badgeWidth(spec.badge) : 0;
    const tx = x + (bw ? bw + 7 : 0);
    const out: HeaderText[] = lines.map((text, k) => ({ text, x: tx, y: cy + k * 15, size, weight: 600, fill: COLOR.title }));
    const w = Math.max(0, ...lines.map((l) => width(l, size, true)));
    let right = tx + w, bottom = cy + Math.max(0, lines.length - 1) * 15 + 8;
    if (spec.repeat) {
      const rw = width(spec.repeat, TYPE.sub);
      if (stacked) { out.push({ text: spec.repeat, x: tx, y: bottom + 7, size: TYPE.sub, weight: 400, fill: COLOR.muted }); bottom += 14; right = Math.max(right, tx + rw); }
      else { out.push({ text: spec.repeat, x: right + 7, y: cy, size: TYPE.sub, weight: 400, fill: COLOR.muted }); right += 7 + rw; }
    }
    if (!out.length && !bw) return;
    headers.push({ groupId: spec.id, badge: spec.badge, badgeBox: bw ? { x, y: cy - 7.5, width: bw, height: 15 } : undefined, lines: out });
    headerBoxes.push({ x, y: cy - 8, width: right - x, height: bottom - cy + 8 });
  };
  cols.forEach((c, i) => {
    if (!c.group) return;
    const s = stages[i], p = pad(c);
    if (H) title(c.group, c.group.label ? [c.group.label] : [], s.x + p, s.y + 18, TYPE.stage, false);
    else title(c.group, gutterLines.get(c) ?? [], s.x + topPad, s.y + p + 9, TYPE.stage, true);
  });
  for (const [id, b] of placed.groups) {
    const spec = g.groups.get(id)!;
    if (spec.parent) title(spec, spec.label ? [spec.label] : [], b.x + NEST_PAD, b.y + 13, 10.5, false);
  }

  const edges = routeAll(g, placed, columnOf, stages, headerBoxes, g.spec.direction === 'RL' || g.spec.direction === 'BT');
  const boxes = [...placed.nodes.values()];
  const { conflicts, touches } = placeLabels(edges, boxes, headerBoxes, [...placed.groups.values()], H ? 'bottom' : 'right');
  let issues = conflicts;
  for (const e of edges) {
    for (const [id, b] of placed.nodes) {
      const own = id === e.spec.from || id === e.spec.to;
      const target = own ? inflate(b, -14) : inflate(b, 2);
      if (target.width > 0 && target.height > 0
        && e.points.some((p, k) => k > 0 && overlaps(segmentBox(e.points[k - 1], p), target, -0.01))) issues++;
    }
  }
  return { placed, edges, headers, columns: tableColumns, issues: issues * 100 + touches };
}

export async function layoutCleanFlow(input: DiagramSpec): Promise<DiagramLayout> {
  const { spec, audit } = normalizeCleanFlow(input);
  if (spec.plot) return { ...computeCleanPlot(spec), styleAudit: audit };

  const g = buildGraph(spec);
  let best = attemptLayout(g, 0);
  for (let round = 1; best.issues > 0 && round <= (best.issues >= 100 ? 6 : 4); round++) {
    const next = attemptLayout(g, round);
    if (next.issues < best.issues) best = next;
  }
  const { placed, edges, headers, columns } = best;

  // Everything that carries ink decides the canvas.
  const ink: Box[] = [
    ...placed.nodes.values(), ...placed.groups.values(),
    ...edges.flatMap((e) => [...e.points.map((p) => ({ ...p, width: 0, height: 0 })), ...(e.labelBox ? [e.labelBox] : [])]),
  ];
  const minX = Math.min(...ink.map((b) => b.x)), minY = Math.min(...ink.map((b) => b.y));
  const maxX = Math.max(...ink.map((b) => b.x + b.width)), maxY = Math.max(...ink.map((b) => b.y + b.height));
  const pad = spec.padding ?? 32;
  const chrome: HeaderText[] = [];
  let y = pad;
  const line = (text: string, size: number, weight: number, fill: string, after: number) => {
    const h = Math.max(size * 1.3, measureRichLine(text, size, weight >= 600).height);
    chrome.push({ text, x: pad, y: y + h / 2, size, weight, fill });
    y += h + after;
  };
  if (spec.title) line(spec.title, TYPE.title, 650, COLOR.title, spec.subtitle ? 3 : 18);
  if (spec.subtitle) line(spec.subtitle, TYPE.subtitle, 400, COLOR.muted, 18);
  const headerHeight = y - pad;
  const dx = Math.round(pad - minX), dy = Math.round(y - minY);
  y = maxY + dy;

  const legend: LegendItem[] = [];
  let right = maxX + dx;
  if (spec.wireLegend?.length) {
    y += 26;
    let x = pad;
    for (const item of spec.wireLegend) {
      const w = 34 + width(item.label, TYPE.sub);
      if (x > pad && x + w > Math.max(right, 420)) { x = pad; y += 18; }
      legend.push({ x, y, label: item.label, style: item.style, arrow: item.arrow, color: paintFromColor(item.color)?.border ?? COLOR.wire });
      right = Math.max(right, x + w);
      x += w + 22;
    }
    y += 6;
  }
  if (spec.caption) {
    y += 18;
    for (const text of wrapInto(spec.caption, TYPE.caption, false, Math.max(260, right - pad))) line(text, TYPE.caption, 400, COLOR.muted, 2);
  }
  right = Math.max(right, ...chrome.map((t) => t.x + width(t.text, t.size, t.weight >= 600)));

  const move = <T extends Pt>(p: T): T => ({ ...p, x: p.x + dx, y: p.y + dy });
  const nodes: PositionedNode[] = [...placed.nodes].map(([id, b]) => ({ spec: g.nodes.get(id)!, ...move(b), isManual: false }));
  const groups: PositionedGroup[] = [...placed.groups].map(([id, b]) => ({ spec: g.groups.get(id)!, ...move(b) }))
    .sort((a, b) => a.depth - b.depth);
  const data: CleanFlowData = {
    text: g.text, columns, chrome, legend,
    headers: headers.map((h) => ({ ...h, badgeBox: h.badgeBox && move(h.badgeBox), lines: h.lines.map(move) })),
  };
  return {
    system: 'clean-flow',
    systemData: { clean: data },
    styleAudit: audit,
    spec: { ...spec, nodes: [...g.nodes.values()], groups: [...g.groups.values()] },
    width: Math.ceil(right + pad), height: Math.ceil(y + pad),
    offsetX: dx, offsetY: dy, headerHeight,
    nodes, groups,
    edges: edges.map((e) => ({ ...e, points: e.points.map(move), labelBox: e.labelBox && move(e.labelBox) })),
    nodeMap: new Map(nodes.map((n) => [n.spec.id, n])),
    groupMap: new Map(groups.map((x) => [x.spec.id, x])),
  };
}
