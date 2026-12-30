/**
 * Stack & column layout for ml-block. Nodes are ranked into shared rows, grouped into columns,
 * and wired with three deterministic route families (spine, left residual rail, right conditioning
 * bus). Any route that would cross a box falls back to an orthogonal A* router.
 *
 * Two idioms sit on top of that:
 *  - Dual streams (`node.spanGroups`): the spanned columns form a cluster with shared ranks and width.
 *    Spanning blocks get a row of their own across the cluster, and the outer columns mirror their
 *    rails and buses outward so nothing has to pass through the center gap.
 *  - Zoom callouts (`group.zoomFrom`): each zoomed group is arranged as an independent part, then
 *    placed in a lane beside its source column.
 */
import { measureRichLine } from '../../core/math';
import type {
  DiagramLayout, DiagramSpec, EdgeSpec, GroupSpec, NodeSpec, PositionedEdge, PositionedGroup, PositionedNode,
} from '../../core/schema';
import { normalizeSpec } from './enforcer';
import { layoutPlot } from './plot';
import { GEO, TYPE } from './tokens';

export interface Box { x: number; y: number; width: number; height: number }
export interface TextItem extends Box { text: string; fontSize: number; groupId: string }
/** Projection cone from a source node (`from`: top, bottom) to a zoomed group (`to`: top, bottom). */
export interface ZoomCone { source: string; group: string; side: 'left' | 'right'; from: [Pt, Pt]; to: [Pt, Pt] }
export interface MlSystemData {
  [key: string]: unknown;
  titles: TextItem[];
  repeats: TextItem[];
  nestedLabels: TextItem[];
  zones: string[];
  title?: TextItem;
  caption: TextItem[];
  plotSvg?: string;
  zoomCones: ZoomCone[];
  /** Boxes of stream columns that a spanning block cuts into several pieces, keyed by group id. */
  segments: Record<string, Box[]>;
}

type Pt = { x: number; y: number };
type Side = 'top' | 'bottom' | 'left' | 'right';
type EdgeKind = 'plain' | 'residual' | 'cond';
interface Plan { spec: EdgeSpec; index: number; kind: EdgeKind; unit: number; railX?: number; label?: string }
interface Item { spec: NodeSpec; unit: number; rank: number; side: boolean; w: number; h: number; x: number }
/** Sibling stream columns joined by spanning blocks. `wide` is the pseudo-unit holding full-row items. */
interface Cluster { streams: GroupSpec[]; parent?: string; units: Unit[]; wide: Unit }
interface Unit {
  group?: GroupSpec; items: Item[]; left: number; right: number; offset: number; busX: number;
  /** Half width of the widest main row. */
  half: number;
  /** Which side residual rails and the conditioning bus run on: -1 left, +1 right. */
  resDir: number; condDir: number;
  cluster?: Cluster;
}
/** A self-contained arrangement of nodes and groups, before routing. */
interface Part {
  nodes: PositionedNode[]; plans: Plan[]; groupMap: Map<string, PositionedGroup>; zones: string[];
  titles: TextItem[]; repeats: TextItem[]; nestedLabels: TextItem[]; segments: Record<string, Box[]>;
}

const textWidth = (t: string, size: number, bold = false) =>
  Math.max(0, ...t.split('\n').map((l) => measureRichLine(l, size, bold).width));

const isOp = (n: NodeSpec) => n.kind === 'op';
const isFlexible = (n: NodeSpec) => n.kind !== 'op' && n.kind !== 'token-grid' && n.kind !== 'ellipsis';

function naturalSize(n: NodeSpec): { w: number; h: number } {
  if (isOp(n)) return { w: GEO.opSize, h: GEO.opSize };
  const lines = n.label ? n.label.split('\n') : [];
  const lineH = lines.map((l) => Math.max(GEO.lineHeight, measureRichLine(l, TYPE.label).height));
  const subs = [...(n.sublabel?.split('\n') ?? []), ...(n.details ?? [])];
  const subH = subs.map((l) => Math.max(GEO.subLineHeight, measureRichLine(l, TYPE.sub).height));
  const textH = [...lineH, ...subH].reduce((a, b) => a + b, 0);
  const textW = Math.max(textWidth(n.label, TYPE.label), ...subs.map((s) => textWidth(s, TYPE.sub)), 0);
  if (n.kind === 'token-grid') {
    const count = tokenCount(n);
    const cols = Math.min(count, 16);
    const rows = Math.ceil(count / cols);
    const gridW = cols * GEO.cell + (cols - 1) * GEO.cellGap;
    const gridH = rows * GEO.cell + (rows - 1) * GEO.cellGap;
    return { w: Math.ceil(Math.max(gridW, textW) + 4), h: Math.ceil(gridH + (textH ? textH + 5 : 0)) };
  }
  if (n.kind === 'ellipsis') return { w: Math.max(36, textW + 8), h: 22 };
  const taper = n.kind === 'trapezoid' || n.kind === 'trapezoid-up' ? GEO.trapezoidInset * 2 : 0;
  const size = { w: Math.ceil(textW + 26 + taper), h: Math.ceil(Math.max(GEO.pillHeight, textH + 16)) };
  // The front face is a little taller than a pill so it reads as a volume.
  return n.kind === 'tensor-cube' ? { w: size.w + GEO.cubeDx, h: size.h + 8 + GEO.cubeDy } : size;
}

export function tokenCount(n: NodeSpec): number {
  return Math.min(64, n.tokens?.length || 4);
}

const emptyUnit = (): Unit => ({ items: [], left: 0, right: 0, offset: 0, busX: 0, half: 0, resDir: -1, condDir: 1 });
const wideKey = (k: number) => -1 - k;
const CLUSTER_COND = /condition|timestep|adaln|pooled/i;

function edgeLabel(e: EdgeSpec): string | undefined {
  const step = e.step === undefined ? '' : `(${e.step})`;
  return [step, e.label ?? ''].filter(Boolean).join(' ') || undefined;
}

/** Columns joined, directly or transitively, by `spanGroups` blocks; left-to-right order is group declaration order. */
function findClusters(spec: DiagramSpec, used: GroupSpec[]): Cluster[] {
  let sets: Array<Set<string>> = [];
  for (const n of spec.nodes) {
    if (!n.spanGroups) continue;
    const ids = n.spanGroups;
    const joined = sets.filter((s) => ids.some((id) => s.has(id)));
    sets = [...sets.filter((s) => !joined.includes(s)), new Set([...joined.flatMap((s) => [...s]), ...ids])];
  }
  return sets.map((set) => {
    const streams = used.filter((g) => set.has(g.id));
    const cluster: Cluster = { streams, parent: streams[0].parent, units: [], wide: emptyUnit() };
    cluster.wide.cluster = cluster;
    return cluster;
  });
}

/** Column indices (first, last) a full-row item covers. */
function coverage(c: Cluster, i: Item): [number, number] {
  const ks = (i.spec.spanGroups ?? []).map((id) => c.streams.findIndex((g) => g.id === id)).filter((k) => k >= 0);
  return ks.length ? [Math.min(...ks), Math.max(...ks)] : [0, c.streams.length - 1];
}

/**
 * Decides which nodes outside the streams get a full row: spanning blocks, members of sibling groups,
 * and anything wired to several streams or to another full-row node. The rest join their only stream.
 */
function assignClusterRows(spec: DiagramSpec, clusters: Cluster[], unitGroups: GroupSpec[], unitOf: Map<string, number>, chain: (id?: string) => string[]) {
  const streamUnits = clusters.map((c) => c.streams.map((g) => unitGroups.indexOf(g)));
  const isRootOf = (c: Cluster, n: NodeSpec) => {
    const around = c.parent ? chain(c.parent) : [];
    return around.length > 0 && chain(n.group).includes(around[around.length - 1]);
  };
  for (const n of spec.nodes) {
    if (unitOf.has(n.id)) continue;
    const spanned = clusters.findIndex((c) => n.spanGroups?.some((id) => c.streams.some((g) => g.id === id)));
    if (spanned >= 0) unitOf.set(n.id, wideKey(spanned));
    else if (n.group) {
      const k = clusters.findIndex((c) => isRootOf(c, n) && !chain(c.parent).includes(n.group!));
      if (k >= 0) unitOf.set(n.id, wideKey(k));
    }
  }
  for (let changed = true; changed; ) {
    changed = false;
    for (const n of spec.nodes) {
      if (unitOf.has(n.id)) continue;
      const near = spec.edges.flatMap((e) => (e.from === n.id ? [e.to] : e.to === n.id ? [e.from] : [])).filter((id) => unitOf.has(id)).map((id) => unitOf.get(id)!);
      if (!near.length) continue;
      const shared = streamUnits.findIndex((us, k) => near.includes(wideKey(k)) || new Set(near.filter((u) => us.includes(u))).size > 1);
      unitOf.set(n.id, shared >= 0 ? wideKey(shared) : near[0]);
      changed = true;
    }
  }
  for (const n of spec.nodes) {
    const k = unitOf.has(n.id) ? -1 : clusters.findIndex((c) => isRootOf(c, n));
    if (k >= 0) unitOf.set(n.id, wideKey(k));
  }
}

/** Gives every full-row item a rank that no covered column uses. */
function separateWideRows(c: Cluster, intra: EdgeSpec[], items: Map<string, Item>, order: NodeSpec[], busSources: Set<Item>, inBlock: (i: Item) => boolean) {
  const all = [...c.units, c.wide].flatMap((u) => u.items);
  const wired = intra.filter((e) => all.includes(items.get(e.from)!));
  const covers = (w: Item, i: Item) => {
    const [lo, hi] = coverage(c, w);
    const [a, b] = c.wide.items.includes(i) ? coverage(c, i) : [c.units.findIndex((u) => u.items.includes(i)), c.units.findIndex((u) => u.items.includes(i))];
    return a <= hi && lo <= b;
  };
  if (!wired.length) {
    // No wiring at all: stack in declaration order, spanning rows closing off the layers before them.
    const placed: Item[] = [];
    for (const n of order) {
      const i = items.get(n.id)!;
      if (!all.includes(i)) continue;
      const wide = c.wide.items.includes(i);
      const below = placed.filter((p) => (wide ? covers(i, p) : c.wide.items.includes(p) ? covers(p, i) : p.unit === i.unit));
      i.rank = Math.max(-1, ...below.map((p) => p.rank)) + 1;
      placed.push(i);
    }
    return;
  }
  // Each stream's own inputs and outputs outside the block clear it entirely, even when stream depths differ.
  const outer = (dir: 'from' | 'to') => {
    const found = new Set<Item>();
    const back = dir === 'from' ? 'to' : 'from';
    const candidates = c.units.flatMap((u) => u.items).filter((i) => !i.side && !inBlock(i));
    for (let changed = true; changed; ) {
      changed = false;
      for (const i of candidates) {
        if (found.has(i) || !wired.some((e) => e[dir] === i.spec.id)) continue;
        if (wired.some((e) => e[back] === i.spec.id && !found.has(items.get(e[dir])!) && !c.wide.items.includes(items.get(e[dir])!))) continue;
        found.add(i);
        changed = true;
      }
    }
    return found;
  };
  const inside = all.filter((i) => !i.side && (i.spec.spanGroups || inBlock(i)));
  const inputs = outer('from');
  const outputs = [...outer('to')].filter((i) => !inputs.has(i));
  if (inputs.size) {
    const last = Math.max(...[...inputs].map((i) => i.rank));
    const lift = Math.max(0, last + 1 - Math.min(...inside.map((i) => i.rank)));
    for (const i of all) if (!inputs.has(i)) i.rank += lift;
    // Slide each input chain up against the block so both streams start on one row.
    for (const u of c.units) {
      const own = u.items.filter((i) => inputs.has(i));
      const slack = last - Math.max(...own.map((i) => i.rank));
      own.forEach((i) => (i.rank += slack));
      const lane = u.items.filter((i) => i.side && inBlock(i));
      const raise = Math.max(0, last + 1 - Math.min(...lane.map((i) => i.rank)));
      lane.forEach((i) => (i.rank += raise));
    }
  }
  if (outputs.length) {
    const lift = Math.max(0, Math.max(...inside.map((i) => i.rank)) + 1 - Math.min(...outputs.map((i) => i.rank)));
    outputs.forEach((i) => (i.rank += lift));
  }
  // Shared inputs that would interrupt the block go below it, shared outputs above it.
  const bottom = new Set(c.wide.items.filter((i) => busSources.has(i)));
  for (let changed = true; changed; ) {
    changed = false;
    for (const i of c.wide.items) {
      if (bottom.has(i) || i.spec.spanGroups || (c.parent && inBlock(i))) continue;
      if (wired.some((e) => e.to === i.spec.id && !bottom.has(items.get(e.from)!))) continue;
      bottom.add(i);
      changed = true;
    }
  }
  // Bottom to top: shared inputs outside the block, stream inputs, shared inputs inside the block, everything else.
  const shared = (within: boolean) => [...bottom].filter((i) => Boolean(c.parent && inBlock(i)) === within);
  const rest = all.filter((i) => !bottom.has(i) && !inputs.has(i));
  let floor = 0;
  for (const layer of [shared(false), [...inputs], shared(true)]) {
    const levels = [...new Set(layer.map((i) => i.rank))].sort((m, n) => m - n);
    layer.forEach((i) => (i.rank = floor + levels.indexOf(i.rank)));
    floor += levels.length;
  }
  const lowest = Math.min(...rest.map((i) => i.rank));
  rest.forEach((i) => (i.rank += floor - lowest));
  const top = c.wide.items.filter((i) => !bottom.has(i) && !i.spec.spanGroups && !(c.parent && inBlock(i))).sort((m, n) => m.rank - n.rank);
  if (top.length) {
    const ceiling = Math.max(...all.filter((i) => !top.includes(i)).map((i) => i.rank));
    const shift = Math.max(0, ceiling + 1 - top[0].rank);
    top.forEach((i) => (i.rank += shift));
  }
  for (const done = new Set<Item>(); done.size < c.wide.items.length; ) {
    const w = c.wide.items.filter((i) => !done.has(i)).sort((m, n) => m.rank - n.rank)[0];
    done.add(w);
    if (!all.some((i) => i !== w && i.rank === w.rank && covers(w, i))) continue;
    const at = w.rank;
    // Already placed rows at this rank cover other columns, so they stay.
    for (const i of all) if (i !== w && i.rank >= at && !(done.has(i) && i.rank === at)) i.rank++;
  }
}

/** Every box a part occupies, including text and rails. */
function partBoxes(p: Part): Box[] {
  return [
    ...p.nodes, ...p.groupMap.values(), ...Object.values(p.segments).flat(), ...p.titles, ...p.repeats, ...p.nestedLabels,
    ...p.plans.flatMap((q) => (q.railX === undefined ? [] : [{ x: q.railX, y: p.nodes[0].y, width: 0, height: 0 }])),
  ];
}

function movePart(p: Part, dx: number, dy: number, only: (x: number) => boolean = () => true) {
  // A group's nominal box may be one of its segments, so move each box object once.
  for (const b of new Set<Box>([...p.nodes, ...p.groupMap.values(), ...Object.values(p.segments).flat(), ...p.titles, ...p.repeats, ...p.nestedLabels])) {
    if (!only(b.x)) continue;
    b.x += dx;
    b.y += dy;
  }
  for (const q of p.plans) if (q.railX !== undefined && only(q.railX)) q.railX += dx;
}

const bounds = (boxes: Box[]) => ({
  x0: Math.min(...boxes.map((b) => b.x)), x1: Math.max(...boxes.map((b) => b.x + b.width)),
  y0: Math.min(...boxes.map((b) => b.y)), y1: Math.max(...boxes.map((b) => b.y + b.height)),
});

/** Arranges the main diagram and every zoomed group separately, then places the callouts in lanes beside their sources. */
function compose(spec: DiagramSpec): Part {
  const index = new Map(spec.edges.map((e, i) => [e, i]));
  const edgeIndex = (e: EdgeSpec) => index.get(e)!;
  const zooms = spec.groups.filter((g) => g.zoomFrom && spec.nodes.some((n) => n.group));
  if (!zooms.length) return arrange(spec, edgeIndex);

  const groups = new Map(spec.groups.map((g) => [g.id, g]));
  const zoomOf = (id?: string): string => {
    for (let g = id ? groups.get(id) : undefined; g; g = g.parent ? groups.get(g.parent) : undefined) if (g.zoomFrom) return g.id;
    return '';
  };
  // Ungrouped nodes follow whatever they are wired to; zoom sources never join their own callout.
  const sources = new Set(zooms.map((g) => g.zoomFrom!));
  const home = new Map<string, string>();
  for (const n of spec.nodes) if (n.group || sources.has(n.id)) home.set(n.id, zoomOf(n.group));
  for (let changed = true; changed; ) {
    changed = false;
    for (const e of spec.edges) {
      for (const [a, b] of [[e.from, e.to], [e.to, e.from]]) {
        if (home.has(a) || !home.has(b) || !spec.nodes.some((n) => n.id === a)) continue;
        home.set(a, home.get(b)!);
        changed = true;
      }
    }
  }
  const partOf = (id: string) => (groups.has(id) && !spec.nodes.some((n) => n.id === id) ? zoomOf(id) : home.get(id) ?? '');
  const slice = (key: string) => arrange({
    ...spec,
    nodes: spec.nodes.filter((n) => partOf(n.id) === key),
    groups: spec.groups.filter((g) => zoomOf(g.id) === key),
    edges: spec.edges.filter((e) => partOf(e.from) === key && partOf(e.to) === key),
  }, edgeIndex);

  const whole = slice('');
  let pending = zooms.filter((z) => [...home.values()].includes(z.id)).map((group) => ({ group, part: slice(group.id) }));
  while (pending.length) {
    const nodeAt = (id: string) => whole.nodes.find((n) => n.spec.id === id);
    // A multiplier sits 10px left of its group; stretch it so both count as one column.
    const all = partBoxes(whole).map((b) => (whole.repeats.includes(b as TextItem) ? { ...b, width: b.width + 11 } : b));
    /** Horizontal extent of the source's column: everything that overlaps it, transitively. */
    const column = (id: string) => {
      const n = nodeAt(id)!;
      let [lo, hi] = [n.x, n.x + n.width];
      for (let grown = true; grown; ) {
        grown = false;
        for (const b of all) {
          if (b.x >= hi || b.x + b.width <= lo || (b.x >= lo && b.x + b.width <= hi)) continue;
          [lo, hi] = [Math.min(lo, b.x), Math.max(hi, b.x + b.width)];
          grown = true;
        }
      }
      return [lo, hi] as const;
    };
    const ready = pending.filter((z) => nodeAt(z.group.zoomFrom!));
    const [lo, hi] = column(ready[0].group.zoomFrom!);
    const lane = ready.filter((z) => column(z.group.zoomFrom!)[0] === lo).map((z) => {
      const box = z.part.groupMap.get(z.group.id)!;
      return { ...z, box, ext: bounds(partBoxes(z.part)), at: cy(nodeAt(z.group.zoomFrom!)!), y: 0 };
    }).sort((m, n) => m.at - n.at);
    pending = pending.filter((z) => !lane.some((l) => l.group === z.group));

    // Right of the source column, pushing later columns aside. If wires run there, use a free left side instead.
    const inColumn = (id: string) => {
      const b = nodeAt(id) ?? whole.groupMap.get(id);
      return Boolean(b && b.x >= lo && b.x < hi);
    };
    const later = all.filter((b) => b.x >= hi);
    const links = [...spec.edges.map((e) => [e.from, e.to]), ...zooms.map((g) => [g.zoomFrom!, g.id])];
    const crossed = links.some(([a, b]) => [a, b].every((id) => nodeAt(id) ?? whole.groupMap.get(id)) && inColumn(a) !== inColumn(b));
    const left = later.length > 0 && crossed && !all.some((b) => b.x + b.width <= lo);
    const overhang = Math.max(...lane.map((z) => (left ? z.ext.x1 - z.box.x - z.box.width : z.box.x - z.ext.x0)));
    const clearance = Math.max(GEO.zoomGap, overhang + 24);
    const reach = Math.max(...lane.map((z) => z.ext.x1 - z.box.x));
    if (!left && later.length) {
      const push = hi + clearance + reach + GEO.columnGap + 16 - Math.min(...later.map((b) => b.x));
      if (push > 0) movePart(whole, push, 0, (x) => x >= hi);
    }

    // Center each callout on its source, stack without overlap, and stay level with the source column.
    let next = -Infinity;
    for (const z of lane) {
      z.y = Math.max(z.at - (cy(z.box) - z.ext.y0), next);
      next = z.y + z.ext.y1 - z.ext.y0 + GEO.zoomStackGap;
    }
    const drift = lane.reduce((sum, z) => sum + z.at - (cy(z.box) - z.ext.y0) - z.y, 0) / lane.length;
    const height = next - GEO.zoomStackGap - lane[0].y;
    const span = bounds(all.filter((b) => b.x >= lo && b.x + b.width <= hi && b.height > 0));
    const slack = [span.y0, span.y1 - height].sort((m, n) => m - n);
    const lift = Math.min(slack[1], Math.max(slack[0], lane[0].y + drift)) - lane[0].y;
    for (const z of lane) {
      const x = left ? lo - clearance - z.box.width : hi + clearance;
      movePart(z.part, x - z.box.x, z.y + lift - z.ext.y0);
      whole.nodes.push(...z.part.nodes);
      whole.plans.push(...z.part.plans);
      z.part.groupMap.forEach((g, id) => whole.groupMap.set(id, g));
      for (const key of ['zones', 'titles', 'repeats', 'nestedLabels'] as const) (whole[key] as unknown[]).push(...z.part[key]);
      Object.assign(whole.segments, z.part.segments);
    }
  }
  for (const e of spec.edges) {
    if (partOf(e.from) !== partOf(e.to)) whole.plans.push({ spec: e, index: edgeIndex(e), kind: 'plain', unit: -1, label: edgeLabel(e) });
  }
  whole.plans.sort((m, n) => m.index - n.index);
  const order = new Map(spec.nodes.map((n, i) => [n.id, i]));
  whole.nodes.sort((m, n) => order.get(m.spec.id)! - order.get(n.spec.id)!);
  return whole;
}

function zoomCone(source: PositionedNode, group: PositionedGroup): ZoomCone {
  const right = cx(group) >= cx(source);
  const cube = source.spec.kind === 'tensor-cube';
  const circle = isOp(source.spec);
  const near = right ? source.x + source.width : source.x;
  const x = right ? group.x : group.x + group.width;
  return {
    source: source.spec.id, group: group.spec.id, side: right ? 'right' : 'left',
    from: [
      { x: circle ? cx(source) : near, y: source.y + (cube && !right ? GEO.cubeDy : 0) },
      { x: circle ? cx(source) : cube && right ? near - GEO.cubeDx : near, y: source.y + source.height },
    ],
    to: [{ x, y: group.y }, { x, y: group.y + group.height }],
  };
}

/** Sections 1-7: ranks, columns, rails, rows and boxes of one self-contained set of nodes, in local coordinates. */
function arrange(spec: DiagramSpec, edgeIndex: (e: EdgeSpec) => number): Part {
  const part: Part = { nodes: [], plans: [], groupMap: new Map(), zones: [], titles: [], repeats: [], nestedLabels: [], segments: {} };
  const groups = new Map(spec.groups.map((g) => [g.id, g]));
  const chain = (id?: string): string[] => {
    const out: string[] = [];
    for (let c = id; c && groups.has(c) && !out.includes(c); c = groups.get(c)!.parent) out.push(c);
    return out;
  };
  const inGroup = (n: NodeSpec, gid: string) => chain(n.group).includes(gid);
  const members = (gid: string) => spec.nodes.filter((n) => inGroup(n, gid));
  const depthOf = (gid: string) => chain(gid).length - 1;
  const inChain = (gid: string, ancestor: string) => chain(gid).includes(ancestor);
  const used = spec.groups.filter((g) => members(g.id).length > 0);

  // ---------- 1. Columns ----------
  const clusters = findClusters(spec, used);
  const clusterOf = (gid: string) => clusters.find((c) => c.streams.some((g) => g.id === gid));
  let unitGroups: GroupSpec[] = [];
  for (const root of used.filter((g) => !g.parent)) {
    const own = clusters.filter((c) => c.streams.some((g) => chain(g.id).includes(root.id)));
    for (const g of own.length ? own.flatMap((c) => c.streams) : [root]) if (!unitGroups.includes(g)) unitGroups.push(g);
  }
  if (unitGroups.length === 1) {
    const kids = used.filter((g) => g.parent === unitGroups[0].id);
    const direct = spec.nodes.some((n) => n.group === unitGroups[0].id);
    const kidOf = (id: string) => {
      const n = spec.nodes.find((x) => x.id === id);
      return kids.find((k) => (n ? inGroup(n, k.id) : k.id === id))?.id;
    };
    const linked = spec.edges.some((e) => kidOf(e.from) && kidOf(e.to) && kidOf(e.from) !== kidOf(e.to));
    if (kids.length >= 2 && !direct && !linked) unitGroups = kids;
  }
  const multi = unitGroups.length >= 2;
  const unitOf = new Map<string, number>();
  for (const n of spec.nodes) {
    const i = multi ? unitGroups.findIndex((g) => inGroup(n, g.id)) : 0;
    if (i >= 0) unitOf.set(n.id, i);
  }
  if (clusters.length) assignClusterRows(spec, clusters, unitGroups, unitOf, chain);
  for (let changed = true; changed; ) {
    changed = false;
    for (const e of spec.edges) {
      for (const [a, b] of [[e.from, e.to], [e.to, e.from]]) {
        if (!unitOf.has(a) && unitOf.has(b) && spec.nodes.some((n) => n.id === a)) {
          unitOf.set(a, unitOf.get(b)!);
          changed = true;
        }
      }
    }
  }
  const loose = spec.nodes.filter((n) => !unitOf.has(n.id));
  loose.forEach((n) => unitOf.set(n.id, unitGroups.length));
  const units: Unit[] = Array.from({ length: unitGroups.length + (loose.length || !unitGroups.length ? 1 : 0) }, (_, i) => ({
    group: multi || unitGroups.length === 1 ? unitGroups[i] : undefined,
    ...emptyUnit(), cluster: multi && unitGroups[i] ? clusterOf(unitGroups[i].id) : undefined,
  }));
  clusters.forEach((c, k) => {
    c.units = units.filter((u) => u.cluster === c);
    c.units[0].condDir = -1;
    c.units[c.units.length - 1].resDir = 1;
    for (const [id, u] of unitOf) if (u === wideKey(k)) unitOf.set(id, units.length);
    units.push(c.wide);
  });
  const isWide = (i: Item) => units[i.unit].cluster?.wide === units[i.unit];
  /** Items in one cluster are ranked together; elsewhere every unit is its own scope. */
  const scope = (i: Item) => units[i.unit].cluster ?? units[i.unit];
  const items = new Map<string, Item>();
  for (const n of spec.nodes) {
    const item: Item = { spec: n, unit: unitOf.get(n.id)!, rank: 0, side: false, x: 0, ...naturalSize(n) };
    items.set(n.id, item);
    units[item.unit].items.push(item);
  }

  // ---------- 2. Side (conditioning) lanes and ranks ----------
  const condRail = (e: EdgeSpec) => e.rail === 'cond' || e.rail === 'right';
  const resRail = (e: EdgeSpec) => e.rail === 'residual' || e.rail === 'left';
  const intra = spec.edges.filter((e) => items.has(e.from) && items.has(e.to) && scope(items.get(e.from)!) === scope(items.get(e.to)!) && e.from !== e.to);
  for (const item of items.values()) {
    const out = intra.filter((e) => e.from === item.spec.id);
    if (!out.length || isWide(item)) continue;
    const explicit = out.every(condRail);
    // In dual streams "context" and "MLP" name main-path layers, not conditioning.
    const names = units[item.unit].cluster ? CLUSTER_COND : /condition|timestep|adaln|context|prompt|\bmlp\b/i;
    const named = names.test(item.spec.label)
      && new Set(out.map((e) => e.to)).size >= 2 && !out.some(resRail);
    if (explicit || named) item.side = true;
  }
  for (let changed = true; changed; ) {
    changed = false;
    for (const item of items.values()) {
      if (item.side || isWide(item)) continue;
      const out = intra.filter((e) => e.from === item.spec.id);
      const hasIn = intra.some((e) => e.to === item.spec.id);
      if (out.length && !hasIn && out.every((e) => items.get(e.to)!.side)) {
        item.side = true;
        changed = true;
      }
    }
  }
  for (const u of units) if (u.items.length && u !== u.cluster?.wide && u.items.every((i) => i.side)) u.items.forEach((i) => (i.side = false));

  // Full-row items that only feed the conditioning buses sit below every other layer of the cluster.
  const busSources = new Set<Item>();
  for (let changed = true; changed; ) {
    changed = false;
    for (const item of items.values()) {
      if (!isWide(item) || item.spec.spanGroups || busSources.has(item)) continue;
      const out = intra.filter((e) => e.from === item.spec.id);
      const feeds = (e: EdgeSpec) => busSources.has(items.get(e.to)!);
      const taps = out.filter((e) => !feeds(e));
      const named = CLUSTER_COND.test(item.spec.label) && new Set(taps.map((e) => e.to)).size >= 2;
      if (!out.length || !taps.every((e) => !isWide(items.get(e.to)!) && (condRail(e) || (named && !resRail(e))))) continue;
      busSources.add(item);
      changed = true;
    }
  }
  const aside = (id: string) => items.get(id)!.side || busSources.has(items.get(id)!);

  const rankEdges = intra.filter((e) => !e.recycle && !(aside(e.from) && !aside(e.to)));
  const forward: EdgeSpec[] = [];
  const state = new Map<string, number>();
  const visit = (id: string) => {
    state.set(id, 1);
    for (const e of rankEdges.filter((x) => x.from === id)) {
      if (state.get(e.to) === 1) continue; // back edge
      forward.push(e);
      if (!state.has(e.to)) visit(e.to);
    }
    state.set(id, 2);
  };
  const hasIncoming = new Set(rankEdges.filter((e) => !e.rail).map((e) => e.to));
  for (const n of spec.nodes) if (!hasIncoming.has(n.id) && !state.has(n.id)) visit(n.id);
  for (const n of spec.nodes) if (!state.has(n.id)) visit(n.id);
  for (let pass = 0; pass < items.size; pass++) {
    let changed = false;
    for (const e of forward) {
      const a = items.get(e.from)!;
      const b = items.get(e.to)!;
      if (b.rank < a.rank + 1) {
        b.rank = a.rank + 1;
        changed = true;
      }
    }
    if (!changed) break;
  }
  // Short input branches slide up toward their merge point so parallel branches share rows.
  for (const item of [...items.values()].sort((a, b) => b.rank - a.rank)) {
    const out = forward.filter((e) => e.from === item.spec.id);
    if (out.length !== 1) continue;
    const slack = items.get(out[0].to)!.rank - item.rank - 1;
    if (slack <= 0) continue;
    const branch = [item];
    for (let k = 0; k < branch.length; k++) {
      for (const e of forward) if (e.to === branch[k].spec.id) branch.push(items.get(e.from)!);
    }
    const linear = branch.every((i) => intra.filter((e) => e.from === i.spec.id).length === 1 && forward.filter((e) => e.to === i.spec.id).length <= 1);
    if (linear) branch.forEach((i) => (i.rank += slack));
  }
  // A column without any wiring stacks in declaration order.
  for (const u of units) if (!u.cluster && !intra.some((e) => items.get(e.from)!.unit === units.indexOf(u))) u.items.forEach((it, i) => (it.rank = i));
  for (const c of clusters) separateWideRows(c, intra, items, spec.nodes, busSources, (i) => (c.parent ? [c.parent] : c.streams.map((g) => g.id)).some((g) => inGroup(i.spec, g)));
  // Outsiders that share rows with a group are pushed to the side lane so the group box cannot swallow them.
  for (const g of used) {
    const inside = members(g.id).map((n) => items.get(n.id)!);
    const lo = Math.min(...inside.map((i) => i.rank));
    const hi = Math.max(...inside.map((i) => i.rank));
    const cluster = units[inside[0].unit].cluster;
    for (const it of cluster ? [...new Set(inside.map((i) => i.unit))].flatMap((k) => units[k].items) : units[inside[0].unit].items) {
      if (!isWide(it) && !inGroup(it.spec, g.id) && it.rank >= lo && it.rank <= hi) it.side = true;
    }
  }

  // ---------- 3. Edge classification ----------
  // Stream rows are aligned with their neighbours, so a rank gap there may simply be empty space.
  const skipsLayer = (a: Item, b: Item) => {
    const c = units[a.unit].cluster;
    const k = c?.units.indexOf(units[a.unit]) ?? -1;
    return !c || [...units[a.unit].items, ...c.wide.items.filter((i) => coverage(c, i)[0] <= k && k <= coverage(c, i)[1])]
      .some((i) => !i.side && !busSources.has(i) && i.rank > a.rank && i.rank < b.rank);
  };
  const plans: Plan[] = spec.edges.map((e) => {
    const a = items.get(e.from);
    const b = items.get(e.to);
    let kind: EdgeKind = 'plain';
    const same = a && b && a.unit === b.unit && a !== b && !isWide(a);
    const bus = a && b && busSources.has(a) && !isWide(b);
    if (same) {
      if (condRail(e) || (a.side && !b.side)) kind = 'cond';
      else if (resRail(e) || (!a.side && !b.side && b.rank - a.rank >= 2 && skipsLayer(a, b))) kind = 'residual';
    } else if (bus) kind = 'cond';
    return { spec: e, index: edgeIndex(e), kind, unit: (bus ? b.unit : a?.unit) ?? 0, label: edgeLabel(e) };
  });

  // A single stack with layers outside the zone gets an inside header instead of a caption below.
  const headed = (g: GroupSpec) => Boolean(g.label) && (depthOf(g.id) > 0 || (!multi && spec.nodes.some((n) => !inGroup(n, g.id))));

  // ---------- 4. Width lock and rows ----------
  const rankCount = Math.max(0, ...[...items.values()].map((i) => i.rank)) + 1;
  const rowsOf = (u: Unit, r: number, side: boolean) => u.items.filter((i) => i.rank === r && i.side === side);
  const nestedKey = (n: NodeSpec, u: Unit) => chain(n.group).filter((g) => g !== u.group?.id).join('/');
  const rowGap = (a: Item, b: Item, u: Unit) => (nestedKey(a.spec, u) === nestedKey(b.spec, u) ? GEO.rowGapX : GEO.groupGapX);

  const lockOf = (us: Unit[]) => Math.max(GEO.minPillWidth, ...us.flatMap((u) => u.items).filter((i) => !i.side && isFlexible(i.spec)).map((i) => i.w));
  // Streams share one width, wide enough for every full-row label to fit across the columns it covers.
  const clusterLock = new Map(clusters.map((c) => [c, Math.max(lockOf(c.units), ...c.wide.items.map((i) => {
    const [from, to] = coverage(c, i);
    return Math.ceil((i.w - GEO.streamGap * (to - from)) / (to - from + 1));
  }))]));
  units.forEach((u) => {
    const lock = u.cluster && u !== u.cluster.wide ? clusterLock.get(u.cluster)! : lockOf([u]);
    const sideLock = Math.max(96, ...u.items.filter((i) => i.side && isFlexible(i.spec)).map((i) => i.w));
    for (const i of u.items) if (i.side && isFlexible(i.spec)) i.w = sideLock;
    const branched = new Set(u.items.filter((i) => !i.side && rowsOf(u, i.rank, false).length > 1));
    const cell = Math.max(0, ...[...branched].filter((i) => isFlexible(i.spec)).map((i) => i.w));
    for (let r = 0; r < rankCount; r++) {
      const row = rowsOf(u, r, false);
      const bary = (it: Item) => {
        const preds = forward.filter((e) => e.to === it.spec.id).map((e) => items.get(e.from)!.x);
        return preds.length ? preds.reduce((a, b) => a + b, 0) / preds.length : 0;
      };
      row.sort((a, b) => nestedKey(a.spec, u).localeCompare(nestedKey(b.spec, u)) || bary(a) - bary(b));
      const flex = row.filter((i) => isFlexible(i.spec));
      const share = (lock - (row.length - 1) * GEO.rowGapX) / Math.max(1, row.length);
      flex.forEach((i) => (i.w = row.length === 1 ? lock : Math.max(cell, share)));
      let x = -(row.reduce((s, i, k) => s + i.w + (k ? rowGap(row[k - 1], i, u) : 0), 0)) / 2;
      row.forEach((i, k) => {
        if (k) x += rowGap(row[k - 1], i, u);
        i.x = x;
        x += i.w;
      });
    }
    for (let r = rankCount - 1; r >= 0; r--) {
      const row = rowsOf(u, r, false);
      if (row.length !== 1 || forward.some((e) => e.to === row[0].spec.id)) continue;
      const out = forward.filter((e) => e.from === row[0].spec.id);
      const next = out.length === 1 ? items.get(out[0].to)! : undefined;
      if (!next || next.unit !== row[0].unit || !(branched.has(next) || next.x + next.w / 2 !== 0)) continue;
      if (isFlexible(row[0].spec) && branched.has(next)) row[0].w = Math.max(cell, next.w);
      row[0].x = next.x + (next.w - row[0].w) / 2;
    }
  });
  const halfAt = (u: Unit, lo: number, hi: number) =>
    Math.max(0, ...u.items.filter((i) => !i.side && i.rank >= lo && i.rank <= hi).map((i) => Math.max(-i.x, i.x + i.w)));

  // ---------- 5. Rails and buses ----------
  const pads = (ids: string[]) => ids.reduce((sum, g) => sum + (depthOf(g) ? GEO.nestedPad : GEO.zonePad), 0);
  units.forEach((u, ui) => {
    const c = u.cluster;
    if (c && u === c.wide) return;
    /** Groups outside the stream column belong to the whole cluster, not to this unit. */
    const own = (g: string) => !c || chain(g).includes(u.group!.id);
    const mainHalf = (u.half = halfAt(u, 0, rankCount));
    const res = plans.filter((p) => p.unit === ui && p.kind === 'residual').map((p) => {
      const a = items.get(p.spec.from)!.rank;
      const b = items.get(p.spec.to)!.rank;
      return { p, lo: Math.min(a, b), hi: Math.max(a, b), track: 0 };
    });
    res.sort((a, b) => a.hi - a.lo - (b.hi - b.lo) || a.lo - b.lo);
    res.forEach((cur, k) => {
      const busy = new Set(res.slice(0, k).filter((o) => o.lo < cur.hi && cur.lo < o.hi).map((o) => o.track));
      while (busy.has(cur.track)) cur.track++;
      cur.p.railX = u.resDir * ((c ? mainHalf : halfAt(u, cur.lo, cur.hi)) + GEO.railOffset + cur.track * GEO.railStep);
    });

    // Mirrored buses run outside the residual rails, which then get crossed by the conditioning taps.
    const railHalf = u.resDir === u.condDir ? Math.max(mainHalf, ...res.map((r) => Math.abs(r.p.railX!))) : mainHalf;
    const conds = plans.filter((p) => p.unit === ui && p.kind === 'cond');
    const sides = u.items.filter((i) => i.side);
    const labelW = Math.max(0, ...conds.map((p) => (p.label ? textWidth(p.label, TYPE.edge) : 0)));
    const sideW = Math.max(0, ...sides.map((i) => i.w));
    let outsider = u.group && sides.some((i) => !inGroup(i.spec, u.group!.id)) ? GEO.zonePad + 8 : 0;
    if (c) {
      const feeders = [...sides, ...conds.map((p) => items.get(p.spec.from)!).filter(isWide)];
      outsider = Math.max(0, ...feeders.map((i) => pads(chain(u.group!.id).filter((g) => !inGroup(i.spec, g)))));
      if (outsider) outsider += 8;
    }
    u.busX = u.condDir * (railHalf + Math.max(c ? 24 + outsider : 36, labelW + 22, sideW ? sideW / 2 + Math.max(16 + outsider, c && labelW ? labelW + 14 : 0) : 0));
    for (let r = 0; r < rankCount; r++) {
      let x = u.busX - sideW / 2;
      for (const i of rowsOf(u, r, true)) {
        i.x = x + (sideW - i.w) / 2;
        x += u.condDir * (sideW + GEO.rowGapX);
      }
    }
    conds.forEach((p) => (p.railX = u.busX));

    let left = -mainHalf;
    let right = mainHalf;
    for (const p of plans) {
      if (p.unit !== ui || p.railX === undefined) continue;
      left = Math.min(left, p.railX);
      right = Math.max(right, p.railX);
    }
    for (const i of sides) {
      left = Math.min(left, i.x);
      right = Math.max(right, i.x + i.w);
    }

    const inUnit = used.filter((g) => own(g.id) && u.items.some((i) => inGroup(i.spec, g.id)));
    const depthPad = Math.max(0, ...u.items.map((i) => pads(chain(i.spec.group).filter(own))));
    left -= depthPad;
    right += depthPad;
    for (const g of inUnit) {
      const w = textWidth(g.label, TYPE.group, true) + 18;
      if (headed(g) && u.resDir < 0) left = Math.min(left, -w);
      else if (headed(g)) right = Math.max(right, w);
    }
    const repeatW = inUnit.filter((g) => g.repeat).reduce((s, g) => s + textWidth(g.repeat!, TYPE.repeat) + 14, 0);
    left -= repeatW;
    const titleW = u.group?.label && !headed(u.group) ? textWidth(u.group.label, TYPE.column) + 8 : 0;
    const mid = (left + repeatW + right) / 2;
    u.left = Math.min(left, mid - titleW / 2);
    u.right = Math.max(right, mid + titleW / 2);
  });

  // The boxes, header and multiplier around a cluster widen its outermost columns only.
  for (const c of clusters) {
    const around = c.parent ? chain(c.parent) : [];
    const [first, last] = [c.units[0], c.units[c.units.length - 1]];
    first.left -= pads(around);
    last.right += pads(around);
    for (const id of around) {
      const g = groups.get(id)!;
      if (headed(g)) first.left = Math.min(first.left, -textWidth(g.label, TYPE.group, true) - 18);
      if (g.repeat) first.left -= textWidth(g.repeat, TYPE.repeat) + 14;
    }
  }

  const scopeAt = (id: string) => (items.has(id) ? scope(items.get(id)!) : undefined);
  const crossUnit = plans.some((p) => scopeAt(p.spec.from) !== scopeAt(p.spec.to));
  let cursor = 0;
  units.forEach((u, ui) => {
    const c = u.cluster;
    if (c && u === c.wide) return;
    u.offset = cursor - u.left;
    const prev = c && c.units[0] !== u ? units[ui - 1] : undefined;
    if (prev) u.offset = Math.max(prev.offset + prev.half + GEO.streamGap + u.half, prev.offset + prev.right + GEO.streamBoxGap - u.left);
    cursor = u.offset + u.right + GEO.columnGap + (crossUnit ? 16 : 0);
    if (!c || c.units[c.units.length - 1] !== u) return;
    for (const i of c.wide.items) {
      const [from, to] = coverage(c, i).map((k) => c.units[k]);
      const [x0, x1] = [from.offset - from.half, to.offset + to.half];
      if (i.spec.spanGroups) i.w = x1 - x0;
      i.x = (x0 + x1 - i.w) / 2;
    }
  });

  // Rank intervals of a group inside a cluster, split at the spanning rows that cover its column.
  // Streams covered by the same rows share intervals, so their boxes line up.
  const piecesOf = (c: Cluster, g: GroupSpec): Array<[number, number]> => {
    const cutsOf = (s: GroupSpec) => {
      const k = c.streams.indexOf(s);
      return c.wide.items.filter((i) => coverage(c, i)[0] <= k && k <= coverage(c, i)[1]).map((i) => i.rank);
    };
    const stream = c.streams.find((s) => chain(g.id).includes(s.id))!;
    const cuts = cutsOf(stream);
    const peers = g === stream ? c.streams.filter((s) => cutsOf(s).join() === cuts.join()) : [g];
    const within = c.units.flatMap((u) => u.items);
    const ranks = within.filter((i) => peers.some((s) => inGroup(i.spec, s.id))).map((i) => i.rank).sort((m, n) => m - n);
    const out: Array<[number, number]> = [];
    ranks.forEach((r, k) => {
      if (!k || cuts.some((q) => ranks[k - 1] < q && q < r)) out.push([r, r]);
      else out[out.length - 1][1] = r;
    });
    return out.filter(([lo, hi]) => within.some((i) => inGroup(i.spec, g.id) && i.rank >= lo && i.rank <= hi));
  };

  // ---------- 6. Dual-cadence rows ----------
  const tb = spec.direction === 'TB';
  const rowH = Array.from({ length: rankCount }, (_, r) =>
    Math.max(GEO.opSize, ...[...items.values()].filter((i) => i.rank === r).map((i) => i.h)));
  const gaps = Array.from({ length: Math.max(0, rankCount - 1) }, (_, r) => {
    let gap: number = GEO.gapTight;
    for (const i of items.values()) if (isOp(i.spec) && (i.rank === r || i.rank === r + 1)) gap = GEO.gapOp;
    for (const p of plans) {
      const a = items.get(p.spec.from);
      const b = items.get(p.spec.to);
      if (!a || !b) continue;
      const touches = Math.min(a.rank, b.rank) === r;
      if (p.kind === 'residual' && a.rank === r) gap = Math.max(gap, GEO.gapOp);
      const straight = a.spec.spanGroups || b.spec.spanGroups; // these attach at the stream's own center
      const shift = isWide(a) || isWide(b) ? units[a.unit].offset - units[b.unit].offset : 0;
      if (p.kind === 'plain' && touches && !straight && Math.abs(a.x + a.w / 2 - b.x - b.w / 2 + shift) > 1) gap = Math.max(gap, GEO.gapBranch);
      if (p.kind === 'plain' && touches && p.label) gap = Math.max(gap, 30);
    }
    let boundary = 0;
    for (const u of units) {
      let need = 0;
      for (const g of used) {
        const c = u.cluster;
        const around = c && !c.streams.some((s) => chain(g.id).includes(s.id));
        const ranks = (around ? [...c.units, c.wide].flatMap((v) => v.items) : u.items).filter((i) => inGroup(i.spec, g.id)).map((i) => i.rank);
        if (!ranks.length) continue;
        if (c && !around) {
          // A spanning row cuts the column box, so every piece needs its own padding.
          const cut = piecesOf(c, g);
          const pad = depthOf(g.id) ? GEO.nestedPad : GEO.zonePad;
          for (const [lo, hi] of cut) need += (hi === r ? pad : 0) + (lo === r + 1 ? pad : 0);
          if (headed(g) && cut[cut.length - 1][1] === r) need += GEO.nestedLabel;
          continue;
        }
        const nested = depthOf(g.id) > 0;
        const pad = nested ? GEO.nestedPad : GEO.zonePad;
        const labelAt = Math.max(...ranks) === r; // header sits at the output end
        if (Math.max(...ranks) === r) need += pad;
        if (Math.min(...ranks) === r + 1) need += pad;
        if (labelAt && headed(g)) need += GEO.nestedLabel;
      }
      boundary = Math.max(boundary, need);
    }
    return boundary ? Math.max(gap, boundary + 12) : gap;
  });
  const rowY: number[] = [];
  let y = 0;
  for (let k = 0; k < rankCount; k++) {
    const r = tb ? k : rankCount - 1 - k;
    rowY[r] = y;
    y += rowH[r] + (k < rankCount - 1 ? gaps[tb ? r : r - 1] : 0);
  }

  const nodes: PositionedNode[] = spec.nodes.map((n) => {
    const i = items.get(n.id)!;
    return { spec: n, x: units[i.unit].offset + i.x, y: rowY[i.rank] + (rowH[i.rank] - i.h) / 2, width: i.w, height: i.h, isManual: false };
  });
  const nodeMap = new Map(nodes.map((n) => [n.spec.id, n]));
  part.nodes = nodes;
  part.plans = plans;
  for (const p of plans) if (p.railX !== undefined) p.railX += units[p.unit].offset;

  // ---------- 7. Group boxes, multipliers, captions ----------
  const groupMap = part.groupMap;
  const repeatBox = new Map<string, TextItem>();
  const boxesOf = (id: string): Box[] => part.segments[id] ?? [groupMap.get(id)!];
  for (const g of [...used].sort((a, b) => depthOf(b.id) - depthOf(a.id))) {
    const boxes: Box[] = [
      ...nodes.filter((n) => n.spec.group === g.id),
      ...used.filter((c) => c.parent === g.id).flatMap((c) => [...boxesOf(c.id), ...(repeatBox.has(c.id) ? [repeatBox.get(c.id)!] : [])]),
    ];
    const xs = boxes.flatMap((b) => [b.x, b.x + b.width]);
    for (const p of plans) {
      const a = nodeMap.get(p.spec.from);
      const b = nodeMap.get(p.spec.to);
      if (p.railX !== undefined && a && b && inGroup(a.spec, g.id) && inGroup(b.spec, g.id)) xs.push(p.railX);
    }
    let branchFloor = -Infinity;
    let branchCeil = Infinity;
    for (const p of plans) {
      const a = nodeMap.get(p.spec.from);
      const b = nodeMap.get(p.spec.to);
      if (p.kind !== 'residual' || p.railX === undefined || !a || !b || inGroup(a.spec, g.id) || !inGroup(b.spec, g.id)) continue;
      xs.push(p.railX);
      // Around a cluster the neighbouring stream's input may be taller, so clear the whole row.
      const from = items.get(p.spec.from)!;
      const [top, bottom] = units[from.unit].cluster ? [rowY[from.rank], rowY[from.rank] + rowH[from.rank]] : [a.y, a.y + a.height];
      if (b.y < a.y) branchFloor = Math.max(branchFloor, top - 6);
      else branchCeil = Math.min(branchCeil, bottom + 6);
    }
    const nested = depthOf(g.id) > 0;
    const pad = nested ? GEO.nestedPad : GEO.zonePad;
    let x0 = Math.min(...xs) - pad;
    const x1 = Math.max(...xs) + pad;
    let y0 = Math.min(branchCeil, Math.min(...boxes.map((b) => b.y)) - pad);
    let y1 = Math.max(branchFloor, Math.max(...boxes.map((b) => b.y + b.height)) + pad);
    const owner = clusters.find((c) => c.streams.some((s) => chain(g.id).includes(s.id)));
    if (owner) {
      const u = owner.units.find((v) => chain(g.id).includes(v.group!.id))!;
      const w = headed(g) ? textWidth(g.label, TYPE.group, true) : 0;
      let right = x1;
      if (w && u.resDir < 0) x0 = Math.min(x0, u.offset - w - 18);
      else if (w) right = Math.max(x1, u.offset + w + 18);
      const cut = piecesOf(owner, g);
      const peers = owner.streams.includes(g) ? owner.streams : [g];
      const pieces = cut.map(([lo, hi], k): Box => {
        const [top, bottom] = [Math.min(rowY[lo], rowY[hi]), Math.max(rowY[lo] + rowH[lo], rowY[hi] + rowH[hi])];
        const content = [
          ...nodes.filter((n) => n.y + n.height > top && n.y < bottom && peers.some((s) => inGroup(n.spec, s.id))),
          ...used.filter((s) => s.parent && peers.some((q) => q.id !== s.id && inChain(s.id, q.id)) && groupMap.has(s.id))
            .flatMap((s) => boxesOf(s.id)).filter((q) => q.y + q.height > top && q.y < bottom),
        ];
        let from = Math.min(...content.map((q) => q.y)) - pad;
        let to = Math.max(...content.map((q) => q.y + q.height)) + pad;
        if (w && k === cut.length - 1) {
          if (tb) to += GEO.nestedLabel;
          else from -= GEO.nestedLabel;
          part.nestedLabels.push({
            text: g.label, fontSize: TYPE.group, groupId: g.id,
            x: u.resDir < 0 ? x0 + 8 : right - 8 - w, y: tb ? to - 19 : from + 4, width: w, height: 15,
          });
        }
        return { x: x0, y: from, width: right - x0, height: to - from };
      });
      // The group's nominal box is its largest piece; the renderer and the parent box use all of them.
      const main = pieces.reduce((m, q) => (q.height > m.height ? q : m));
      if (pieces.length > 1) part.segments[g.id] = pieces;
      groupMap.set(g.id, { spec: g, ...main, depth: depthOf(g.id) });
      if (g.repeat) {
        const rw = textWidth(g.repeat, TYPE.repeat);
        const item = { text: g.repeat, fontSize: TYPE.repeat, groupId: g.id, x: x0 - rw - 10, y: main.y + main.height / 2 - 13, width: rw, height: 26 };
        repeatBox.set(g.id, item);
        part.repeats.push(item);
      }
      continue;
    }
    if (headed(g)) {
      if (tb) y1 += GEO.nestedLabel;
      else y0 -= GEO.nestedLabel;
      const home = units[items.get(members(g.id)[0].id)!.unit];
      const u = home.cluster?.units[0] ?? home;
      const w = textWidth(g.label, TYPE.group, true);
      x0 = Math.min(x0, u.offset - w - 18);
      part.nestedLabels.push({ text: g.label, fontSize: TYPE.group, groupId: g.id, x: x0 + 8, y: tb ? y1 - 19 : y0 + 4, width: w, height: 15 });
    }
    groupMap.set(g.id, { spec: g, x: x0, y: y0, width: x1 - x0, height: y1 - y0, depth: depthOf(g.id) });
    if (g.repeat) {
      const w = textWidth(g.repeat, TYPE.repeat);
      const item = { text: g.repeat, fontSize: TYPE.repeat, groupId: g.id, x: x0 - w - 10, y: (y0 + y1) / 2 - 13, width: w, height: 26 };
      repeatBox.set(g.id, item);
      part.repeats.push(item);
    }
  }
  const zones = used.filter((g) => depthOf(g.id) === 0);
  // Nested streams keep the nested tint so they stay visible on their parent's zone.
  part.zones = unitGroups.filter((g) => !g.parent || !clusterOf(g.id)).map((g) => g.id);
  if (multi && !loose.length && spec.nodes.every((n) => n.group)) {
    const roots = zones.filter((z) => clusters.some((c) => c.parent && inChain(c.parent, z.id)));
    const boxes = [...unitGroups.filter((g) => !clusterOf(g.id)), ...roots].map((g) => groupMap.get(g.id)!);
    const top = Math.min(...boxes.map((b) => b.y));
    const bottom = Math.max(...boxes.map((b) => b.y + b.height));
    for (const b of boxes) {
      b.y = top;
      b.height = bottom - top;
    }
  }
  const contentBottom = Math.max(...nodes.map((n) => n.y + n.height), ...used.flatMap((g) => boxesOf(g.id)).map((g) => g.y + g.height));
  const titled = [...unitGroups, ...zones.filter((z) => !unitGroups.includes(z))];
  for (const g of titled) {
    if (!g.label || headed(g)) continue;
    const box = groupMap.get(g.id)!;
    const w = textWidth(g.label, TYPE.column);
    const wrapper = !unitGroups.includes(g) && !clusters.some((c) => c.parent && inChain(c.parent, g.id));
    part.titles.push({ text: g.label, fontSize: TYPE.column, groupId: g.id, x: box.x + box.width / 2 - w / 2, y: contentBottom + (wrapper ? 30 : 9), width: w, height: 19 });
  }
  return part;
}

export async function layoutMlBlock(input: DiagramSpec): Promise<DiagramLayout> {
  const { spec, audit } = normalizeSpec(input);
  if (spec.panels?.length) throw new Error('ml-block lays out one panel at a time; compose panels outside the system.');

  const data: MlSystemData = { titles: [], repeats: [], nestedLabels: [], zones: [], caption: [], zoomCones: [], segments: {} };
  const base: DiagramLayout = {
    system: 'ml-block', systemData: data, styleAudit: audit, spec, width: 0, height: 0, offsetX: 0, offsetY: 0,
    headerHeight: 0, nodes: [], groups: [], edges: [], nodeMap: new Map(), groupMap: new Map(),
  };
  if (spec.plot) {
    const plot = layoutPlot(spec.plot);
    const header = spec.title ? 26 : 0;
    const width = Math.max(plot.width, spec.title ? textWidth(spec.title, TYPE.title, true) + 24 : 0);
    if (spec.title) data.title = { text: spec.title, fontSize: TYPE.title, groupId: '', x: 0, y: 4, width, height: 20 };
    data.plotSvg = `<g transform="translate(${Math.round((width - plot.width) / 2)}, ${header})">${plot.body}</g>`;
    return { ...base, width, height: plot.height + header, headerHeight: header };
  }

  const { nodes, plans, groupMap, ...placed } = compose(spec);
  Object.assign(data, placed);
  const nodeMap = new Map(nodes.map((n) => [n.spec.id, n]));
  const tb = spec.direction === 'TB';

  // ---------- 8. Routing ----------
  const fixed: Box[] = [...data.titles, ...data.repeats, ...data.nestedLabels];
  const rectOf = (id: string) => nodeMap.get(id) ?? groupMap.get(id);
  const edges: PositionedEdge[] = [];
  for (const p of plans) {
    const a = rectOf(p.spec.from);
    const b = rectOf(p.spec.to);
    if (!a || !b) continue;
    let pts = p.spec.recycle && p.kind === 'plain' ? null : deterministicRoute(p, a, b, tb);
    const obstacles = [...nodes.filter((n) => n !== a && n !== b), ...fixed];
    if (!pts || hits(pts, obstacles, 4) || hits(pts, [a, b].map(core), 0)) pts = astar(a, b, obstacles, edges);
    pts = simplify(pts);
    edges.push({
      index: p.index, id: p.spec.id ?? `e${p.index}`, spec: { ...p.spec, label: p.label }, points: pts,
      fromSide: sideOf(a, pts[0]), toSide: sideOf(b, pts[pts.length - 1]),
    });
  }

  // ---------- 9. Edge labels ----------
  const taken: Box[] = [...nodes, ...fixed];
  const spanned = new Set(nodes.flatMap((n) => n.spec.spanGroups ?? []));
  for (const edge of edges) {
    if (!edge.spec.label) continue;
    const m = measureRichLine(edge.spec.label, TYPE.edge);
    const tap = plans[edge.index]?.kind === 'cond';
    const target = nodeMap.get(edge.spec.to);
    const column = tap && target?.spec.group && spanned.has(target.spec.group) ? groupMap.get(target.spec.group) : undefined;
    edge.labelBox = placeLabel(column ? outsideColumn(edge.points, column, m.width + 8, edges.filter((e) => e !== edge)) : edge.points, m.width + 4, m.height, tap, taken, edges);
    taken.push(edge.labelBox);
  }

  // ---------- 10. Normalize to canvas coordinates ----------
  const all: Box[] = [
    ...nodes, ...groupMap.values(), ...Object.values(data.segments).flat(), ...fixed, ...edges.flatMap((e) => (e.labelBox ? [e.labelBox] : [])),
    ...edges.flatMap((e) => e.points.map((pt) => ({ x: pt.x, y: pt.y, width: 0, height: 0 }))),
  ];
  const pad = spec.padding;
  const minX = Math.min(...all.map((b) => b.x));
  const minY = Math.min(...all.map((b) => b.y));
  const contentW = Math.max(...all.map((b) => b.x + b.width)) - minX;
  const contentH = Math.max(...all.map((b) => b.y + b.height)) - minY;
  const titleW = spec.title ? textWidth(spec.title, TYPE.title, true) : 0;
  const width = Math.ceil(Math.max(contentW, titleW) + pad * 2);
  const header = spec.title ? 30 : 0;
  const captionLines = spec.caption ? wrap(spec.caption, width - pad * 2, TYPE.caption) : [];
  const dx = pad - minX + (width - pad * 2 - contentW) / 2;
  const dy = pad + header - minY;
  for (const b of [...nodes, ...groupMap.values(), ...Object.values(data.segments).flat(), ...fixed, ...edges.flatMap((e) => (e.labelBox ? [e.labelBox] : []))]) {
    b.x += dx;
    b.y += dy;
  }
  for (const e of edges) e.points = e.points.map((pt) => ({ x: pt.x + dx, y: pt.y + dy }));
  for (const g of groupMap.values()) {
    const source = g.spec.zoomFrom ? nodeMap.get(g.spec.zoomFrom) : undefined;
    if (source) data.zoomCones.push(zoomCone(source, g));
  }
  if (spec.title) data.title = { text: spec.title, fontSize: TYPE.title, groupId: '', x: 0, y: pad - 4, width, height: 20 };
  const captionTop = pad + header + contentH + 10;
  data.caption = captionLines.map((text, i) => ({ text, fontSize: TYPE.caption, groupId: '', x: 0, y: captionTop + i * 15, width, height: 15 }));
  const height = Math.ceil(pad * 2 + header + contentH + (captionLines.length ? captionLines.length * 15 + 10 : 0));

  return {
    ...base, width, height, headerHeight: header, nodes, edges, nodeMap, groupMap,
    groups: [...groupMap.values()].sort((a, b) => a.depth - b.depth),
  };
}

function wrap(text: string, max: number, size: number): string[] {
  const lines: string[] = [];
  for (const word of text.match(/(\$[^$]*\$|[^\s$])+/g) ?? [text]) {
    const last = lines[lines.length - 1];
    if (last !== undefined && measureRichLine(`${last} ${word}`, size).width <= max) lines[lines.length - 1] = `${last} ${word}`;
    else lines.push(word);
  }
  return lines;
}

const cx = (b: Box) => b.x + b.width / 2;
const cy = (b: Box) => b.y + b.height / 2;
const isTrapezoid = (b: PositionedNode | PositionedGroup) => 'isManual' in b && (b.spec.kind === 'trapezoid' || b.spec.kind === 'trapezoid-up');

const isSpan = (b: PositionedNode | PositionedGroup) => 'isManual' in b && Boolean(b.spec.spanGroups);

/** Port on a side. Spanning blocks take top/bottom ports at the center of the other endpoint's column. */
function anchor(b: PositionedNode | PositionedGroup, side: Side, other?: PositionedNode | PositionedGroup): Pt {
  if (other && isSpan(b) && (side === 'top' || side === 'bottom')) {
    // Two spanning blocks meet in the middle of their shared width.
    const x = isSpan(other) ? (Math.max(b.x, other.x) + Math.min(b.x + b.width, other.x + other.width)) / 2 : cx(other);
    if (x > b.x + 12 && x < b.x + b.width - 12) return { x, y: side === 'top' ? b.y : b.y + b.height };
  }
  const inset = isTrapezoid(b) ? GEO.trapezoidInset / 2 : 0;
  if (side === 'left') return { x: b.x + inset, y: cy(b) };
  if (side === 'right') return { x: b.x + b.width - inset, y: cy(b) };
  return { x: cx(b), y: side === 'top' ? b.y : b.y + b.height };
}

function deterministicRoute(p: Plan, a: PositionedNode | PositionedGroup, b: PositionedNode | PositionedGroup, tb: boolean): Pt[] | null {
  if (a === b) return null;
  const up = cy(b) < cy(a);
  const exit: Side = up ? 'top' : 'bottom';
  const entry: Side = up ? 'bottom' : 'top';
  if (p.kind === 'residual' && p.railX !== undefined) {
    const side: Side = p.railX < cx(b) ? 'left' : 'right';
    const t = anchor(b, side);
    const forwardFlow = tb ? !up : up;
    if (!forwardFlow) return [anchor(a, side), { x: p.railX, y: cy(a) }, { x: p.railX, y: t.y }, t];
    const s = anchor(a, exit);
    const branch = s.y + (up ? -14 : 14);
    return [s, { x: s.x, y: branch }, { x: p.railX, y: branch }, { x: p.railX, y: t.y }, t];
  }
  if (p.kind === 'cond' && p.railX !== undefined) {
    const side: Side = p.railX > cx(b) ? 'right' : 'left';
    const t = anchor(b, side);
    if (Math.abs(cy(a) - t.y) < 1) return [anchor(a, side === 'right' ? 'left' : 'right'), t];
    if (Math.abs(cx(a) - p.railX) < a.width / 2) {
      const s = { x: p.railX, y: anchor(a, exit).y };
      return [s, { x: p.railX, y: t.y }, t];
    }
    return [anchor(a, side), { x: p.railX, y: cy(a) }, { x: p.railX, y: t.y }, t];
  }
  if (Math.abs(cy(a) - cy(b)) < 1) {
    return cx(b) > cx(a) ? [anchor(a, 'right'), anchor(b, 'left')] : [anchor(a, 'left'), anchor(b, 'right')];
  }
  const s = anchor(a, exit, b);
  const t = anchor(b, entry, a);
  const boxy = (n: PositionedNode | PositionedGroup) => !('isManual' in n) || n.spec.kind === undefined || n.spec.kind === 'default';
  if (isSpan(a) || isSpan(b)) { /* ports are already on the stream center */ }
  else if (boxy(b) && Math.abs(s.x - cx(b)) < b.width / 2 - 12) t.x = s.x;
  else if (boxy(a) && Math.abs(t.x - cx(a)) < a.width / 2 - 12) s.x = t.x;
  if (Math.abs(s.x - t.x) < 1) return [s, t];
  // Branch off close to the source and merge close to the target.
  const mid = (s.y + t.y) / 2;
  return [s, { x: s.x, y: mid }, { x: t.x, y: mid }, t];
}

/** Interior of a node, used to reject routes that run through their own endpoint. */
function core(b: Box): Box {
  const mx = Math.min(10, b.width * 0.3);
  const my = Math.min(10, b.height * 0.3);
  return { x: b.x + mx, y: b.y + my, width: b.width - mx * 2, height: b.height - my * 2 };
}

function segHits(p: Pt, q: Pt, r: Box, pad: number): boolean {
  return Math.min(p.x, q.x) < r.x + r.width + pad && Math.max(p.x, q.x) > r.x - pad
    && Math.min(p.y, q.y) < r.y + r.height + pad && Math.max(p.y, q.y) > r.y - pad;
}

function hits(pts: Pt[], obstacles: Box[], pad: number): boolean {
  return pts.some((pt, i) => i > 0 && obstacles.some((o) => segHits(pts[i - 1], pt, o, pad)));
}

/** Orthogonal A* over the Hanan grid of obstacle boundaries, with a bend penalty. */
function astar(a: PositionedNode | PositionedGroup, b: PositionedNode | PositionedGroup, others: Box[], wires: PositionedEdge[]): Pt[] {
  const lanes = wires.flatMap((w) => w.points.slice(1).map((q, i) => [w.points[i], q] as const));
  const overlap = (p: Pt, q: Pt) => lanes.reduce((sum, [m, n]) => {
    const flat = Math.abs(p.y - q.y) < 0.01 && Math.abs(m.y - n.y) < 0.01 && Math.abs(p.y - m.y) < 3;
    const tall = Math.abs(p.x - q.x) < 0.01 && Math.abs(m.x - n.x) < 0.01 && Math.abs(p.x - m.x) < 3;
    if (!flat && !tall) return sum;
    const k = flat ? 'x' : 'y';
    return sum + Math.max(0, Math.min(Math.max(p[k], q[k]), Math.max(m[k], n[k])) - Math.max(Math.min(p[k], q[k]), Math.min(m[k], n[k])));
  }, 0);
  const sides: Side[] = ['top', 'bottom', 'left', 'right'];
  const STUB = 10;
  const stub = (p: Pt, s: Side): Pt => ({
    x: p.x + (s === 'left' ? -STUB : s === 'right' ? STUB : 0),
    y: p.y + (s === 'top' ? -STUB : s === 'bottom' ? STUB : 0),
  });
  const obstacles = [...others, a, b];
  const starts = sides.map((s) => ({ port: anchor(a, s, b), at: stub(anchor(a, s, b), s) }));
  const ends = sides.map((s) => ({ port: anchor(b, s, a), at: stub(anchor(b, s, a), s) }));
  const uniq = (v: number[]) => [...new Set(v.map((n) => Math.round(n * 100) / 100))].sort((m, n) => m - n);
  const ports = [...starts, ...ends].map((s) => s.at);
  const xsRaw = [...ports.map((p) => p.x), ...obstacles.flatMap((o) => [o.x - 8, o.x + o.width + 8])];
  const ysRaw = [...ports.map((p) => p.y), ...obstacles.flatMap((o) => [o.y - 8, o.y + o.height + 8])];
  const xs = uniq([...xsRaw, Math.min(...xsRaw) - 16, Math.max(...xsRaw) + 16]);
  const ys = uniq([...ysRaw, Math.min(...ysRaw) - 16, Math.max(...ysRaw) + 16]);
  const at = (i: number, j: number) => ({ x: xs[i], y: ys[j] });
  const index = (p: Pt) => [xs.indexOf(Math.round(p.x * 100) / 100), ys.indexOf(Math.round(p.y * 100) / 100)];

  type State = { i: number; j: number; dir: number; cost: number; prev?: State; port?: Pt };
  const heap: State[] = [];
  const push = (s: State) => {
    heap.push(s);
    for (let k = heap.length - 1; k > 0; ) {
      const up = (k - 1) >> 1;
      if (heap[up].cost <= heap[k].cost) break;
      [heap[up], heap[k]] = [heap[k], heap[up]];
      k = up;
    }
  };
  const pop = () => {
    const top = heap[0];
    const last = heap.pop()!;
    if (heap.length) {
      heap[0] = last;
      for (let k = 0; ; ) {
        let m = k;
        for (const c of [2 * k + 1, 2 * k + 2]) if (c < heap.length && heap[c].cost < heap[m].cost) m = c;
        if (m === k) break;
        [heap[m], heap[k]] = [heap[k], heap[m]];
        k = m;
      }
    }
    return top;
  };
  // Prefer ports no other wire is using, so arrowheads and departures never stack.
  const busy = (p: Pt) => wires.some((w) => [w.points[0], w.points[w.points.length - 1]].some((q) => Math.hypot(q.x - p.x, q.y - p.y) < 3));
  const open = <T extends { port: Pt; at: Pt }>(list: T[]) => {
    const clear = list.filter((e) => !hits([e.port, e.at], others, 3));
    const unused = clear.filter((e) => !busy(e.port));
    return unused.length ? unused : clear;
  };
  const usableStarts = open(starts);
  starts.forEach((s, k) => {
    if (!usableStarts.includes(s)) return;
    const [i, j] = index(s.at);
    push({ i, j, dir: k < 2 ? 1 : 0, cost: overlap(s.port, s.at) * 4, port: s.port });
  });
  const goals = new Map(open(ends).map((e) => [index(e.at).join(), e.port]));
  const seen = new Set<string>();
  while (heap.length) {
    const s = pop();
    const goal = goals.get(`${s.i},${s.j}`);
    if (goal) {
      const path: Pt[] = [goal];
      let cur: State = s;
      for (;;) {
        path.push(at(cur.i, cur.j));
        if (!cur.prev) break;
        cur = cur.prev;
      }
      path.push(cur.port!);
      return path.reverse();
    }
    const key = `${s.i},${s.j},${s.dir}`;
    if (seen.has(key)) continue;
    seen.add(key);
    for (const [di, dj, dir] of [[1, 0, 0], [-1, 0, 0], [0, 1, 1], [0, -1, 1]]) {
      const i = s.i + di;
      const j = s.j + dj;
      if (i < 0 || j < 0 || i >= xs.length || j >= ys.length) continue;
      if (hits([at(s.i, s.j), at(i, j)], obstacles, 3)) continue;
      const len = Math.abs(xs[i] - xs[s.i]) + Math.abs(ys[j] - ys[s.j]);
      push({ i, j, dir, cost: s.cost + len + overlap(at(s.i, s.j), at(i, j)) * 4 + (dir === s.dir ? 0 : 28), prev: s });
    }
  }
  return [anchor(a, 'right'), anchor(b, 'right')]; // unreachable: the auditor will report it
}

function simplify(pts: Pt[]): Pt[] {
  const out: Pt[] = [];
  for (const p of pts) {
    const q = out[out.length - 1];
    if (q && Math.abs(q.x - p.x) < 0.01 && Math.abs(q.y - p.y) < 0.01) continue;
    const r = out[out.length - 2];
    if (q && r && ((Math.abs(r.x - q.x) < 0.01 && Math.abs(q.x - p.x) < 0.01) || (Math.abs(r.y - q.y) < 0.01 && Math.abs(q.y - p.y) < 0.01))) out.pop();
    out.push(p);
  }
  return out;
}

function sideOf(b: Box, p: Pt): Side {
  const d: Array<[Side, number]> = [
    ['top', Math.abs(p.y - b.y)], ['bottom', Math.abs(p.y - b.y - b.height)],
    ['left', Math.abs(p.x - b.x)], ['right', Math.abs(p.x - b.x - b.width)],
  ];
  return d.sort((m, n) => m[1] - n[1])[0][0];
}

/**
 * Narrows the last run of a conditioning tap to one clear stretch for its label: before the stream box if
 * that is long enough, otherwise the longest stretch between crossing wires.
 */
function outsideColumn(pts: Pt[], column: Box, need: number, others: PositionedEdge[]): Pt[] {
  const [p, q] = pts.slice(-2);
  if (Math.abs(p.y - q.y) > 0.01) return pts;
  const dir = Math.sign(q.x - p.x);
  const border = dir > 0 ? column.x : column.x + column.width;
  const crossings = others.flatMap((e) => e.points.slice(1).flatMap((n, i) => {
    const m = e.points[i];
    return Math.abs(m.x - n.x) < 0.01 && Math.min(m.y, n.y) < p.y && Math.max(m.y, n.y) > p.y ? [m.x] : [];
  }));
  const run = (cuts: number[]) => {
    const xs = [p.x, ...cuts.filter((x) => (x - p.x) * dir > 1 && (q.x - x) * dir > 1), q.x].sort((m, n) => (m - n) * dir);
    return xs.slice(1).map((x, i) => ({ from: xs[i], to: x, len: Math.abs(x - xs[i]) }));
  };
  const outside = run([border, ...crossings]).find((g) => g.len >= need && (border - g.to) * dir >= -0.01);
  const best = outside ?? run(crossings).reduce((m, g) => (g.len > m.len ? g : m));
  return [{ x: best.from, y: p.y }, { x: best.to, y: p.y }];
}

function placeLabel(pts: Pt[], w: number, h: number, tap: boolean, taken: Box[], edges: PositionedEdge[]): Box {
  const segments = pts.slice(1).map((q, i) => ({ p: pts[i], q, len: Math.hypot(q.x - pts[i].x, q.y - pts[i].y) }));
  if (tap) segments.reverse(); // the tap into the target carries the math label
  else segments.sort((a, b) => b.len - a.len);
  const free = (box: Box) =>
    !taken.some((o) => box.x - 2 < o.x + o.width && box.x + box.width + 2 > o.x && box.y - 2 < o.y + o.height && box.y + box.height + 2 > o.y)
    && !edges.some((e) => hits(e.points, [box], 0));
  for (let step = 0; step < 12; step++) {
    const off = 2 + step * 8;
    for (const { p, q } of segments) {
      const mx = (p.x + q.x) / 2;
      const my = (p.y + q.y) / 2;
      const boxes = Math.abs(p.y - q.y) < 0.01
        ? [{ x: mx - w / 2, y: p.y - h - off }, { x: mx - w / 2, y: p.y + off }]
        : [{ x: p.x + off + 3, y: my - h / 2 }, { x: p.x - w - off - 3, y: my - h / 2 }];
      for (const at of boxes) {
        const box = { ...at, width: w, height: h };
        if (free(box)) return box;
      }
    }
  }
  const right = Math.max(...taken.map((o) => o.x + o.width));
  return { x: right + 6, y: pts[0].y - h / 2, width: w, height: h };
}
