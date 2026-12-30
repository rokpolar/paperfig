import type {
  DiagramLayout, DiagramSpec, EdgeSpec, NodeSpec, PanelSpec,
  PositionedEdge, PositionedGroup, PositionedNode,
} from '../../core/schema';
import { measureRichLine } from '../../core/math';
import { enforceNatureStyle } from './enforcer';
import { computeNaturePlot } from './plot';
import { ROLE_WIRE, HIGHWAY, SIZE, TRACK_PALETTE } from './tokens';

export interface Rect { x: number; y: number; width: number; height: number }
export interface Pt { x: number; y: number }
export type Side = 'top' | 'bottom' | 'left' | 'right';

export interface NodeText { text: string; size: number; height: number; width: number; italic?: boolean }
export interface TrackMark extends Rect { label: string; color: string; glyph: 'matrix' | 'strip' | 'drum' | 'none' }
export interface NatureData {
  nodeText: Record<string, NodeText[]>;
  edgeColors: string[];
  trackMarks: TrackMark[];
}

const GLYPH_BOX = { matrix: { w: 32, h: 32 }, strip: { w: 56, h: 9 }, drum: { w: 22, h: 24 } };

export function glyphOf(n: NodeSpec): 'matrix' | 'strip' | 'drum' | undefined {
  if (n.shape === 'cylinder' || n.shape === 'circle') return undefined;
  if (n.kind === 'matrix-patch' || n.glyph === 'matrix') return 'matrix';
  if (n.kind === 'vector-strip' || n.glyph === 'strip') return 'strip';
  return undefined;
}

export const glyphSize = (g: 'matrix' | 'strip' | 'drum') => GLYPH_BOX[g];

// ───────────────────────────── node sizing ─────────────────────────────

function wrap(text: string, max: number): string[] {
  return text.split('\n').flatMap((line) => {
    if (line.includes('$') || line.length <= max) return [line];
    const lines: string[] = [];
    let cur = '';
    for (const word of line.split(' ')) {
      if (cur && cur.length + word.length + 1 > max) { lines.push(cur); cur = word; }
      else cur = cur ? `${cur} ${word}` : word;
    }
    return [...lines, cur];
  });
}

function nodeLines(n: NodeSpec): NodeText[] {
  const make = (text: string, size: number): NodeText => {
    const m = measureRichLine(text, size);
    return { text, size, width: m.width, height: Math.max(size * 1.22, m.height) };
  };
  return [
    ...wrap(n.label, 18).map((t) => make(t, SIZE.label)),
    ...(n.sublabel ? wrap(n.sublabel, 22).map((t) => make(t, SIZE.sub)) : []),
    ...(n.details ?? []).map((t) => make(t, SIZE.detail)),
  ];
}

function nodeSize(n: NodeSpec, lines: NodeText[], maxWeight: number): { width: number; height: number } {
  const textW = Math.max(0, ...lines.map((l) => l.width));
  const textH = lines.reduce((s, l) => s + l.height, 0);
  if (n.shape === 'circle') {
    const isOp = textW <= 14;
    const d = isOp ? Math.min(22, Math.max(18, n.width ?? 20)) : Math.ceil(Math.max(textW, textH) + 14);
    return { width: d, height: d };
  }
  const g = glyphOf(n);
  const minW = Math.ceil(Math.max(textW, g ? GLYPH_BOX[g].w : 0) + 18);
  const minH = Math.ceil(textH + (g ? GLYPH_BOX[g].h + 7 : 0) + (n.shape === 'cylinder' ? 26 : 14));

  let w = 74;
  let h = 46;
  if (n.weight) {
    // Sublinear in weight: 48 blocks anchors the figure without dwarfing 2 blocks.
    const t = Math.log1p(n.weight) / Math.log1p(maxWeight);
    w = 70 + 116 * t * t;
    h = 54 + 96 * t * t;
  } else if (n.shape !== 'cylinder' && !g) {
    const key = `${n.label} ${n.sublabel ?? ''}`.toLowerCase();
    if (/former|transformer|diffusion|backbone|trunk|blocks?\b/.test(key) || n.role === 'attention') { w = 132; h = 96; }
    else if (/embed|encoder|tokeni|stem/.test(key)) { w = 76; h = 104; }
    else if (/head|output|confidence|loss|predict/.test(key) || n.role === 'output') { w = 80; h = 44; }
  }
  return {
    width: n.width ?? Math.ceil(Math.max(minW, w)),
    height: n.height ?? Math.ceil(Math.max(minH, h)),
  };
}

// ───────────────────────────── geometry ─────────────────────────────

const overlap = (a: Rect, b: Rect, m = 0) =>
  a.x - m < b.x + b.width && a.x + a.width + m > b.x && a.y - m < b.y + b.height && a.y + a.height + m > b.y;

const segRect = (a: Pt, b: Pt): Rect => ({
  x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), width: Math.abs(a.x - b.x), height: Math.abs(a.y - b.y),
});

const union = (rects: Rect[]): Rect => {
  if (!rects.length) return { x: 0, y: 0, width: 0, height: 0 };
  const x = Math.min(...rects.map((r) => r.x));
  const y = Math.min(...rects.map((r) => r.y));
  return {
    x, y,
    width: Math.max(...rects.map((r) => r.x + r.width)) - x,
    height: Math.max(...rects.map((r) => r.y + r.height)) - y,
  };
};

function simplify(pts: Pt[]): Pt[] {
  const out: Pt[] = [];
  for (const p of pts) {
    const prev = out[out.length - 1];
    if (prev && Math.abs(prev.x - p.x) < 0.5 && Math.abs(prev.y - p.y) < 0.5) continue;
    const before = out[out.length - 2];
    if (before && prev) {
      const sameX = Math.abs(before.x - prev.x) < 0.5 && Math.abs(prev.x - p.x) < 0.5;
      const sameY = Math.abs(before.y - prev.y) < 0.5 && Math.abs(prev.y - p.y) < 0.5;
      if (sameX || sameY) out.pop();
    }
    out.push(p);
  }
  return out;
}

// ───────────────────────────── ranking ─────────────────────────────

interface Box extends Rect { id: string; spec: NodeSpec; rank: number }

function analyse(boxes: Box[], edges: EdgeSpec[], resolve: (id: string, end: 'from' | 'to') => string | undefined) {
  const links = edges.map((e) => ({ from: resolve(e.from, 'from'), to: resolve(e.to, 'to') }));
  const back = edges.map((e, i) => Boolean(e.recycle) || links[i].from === links[i].to);
  const out = new Map<string, number[]>();
  links.forEach((l, i) => {
    if (!back[i] && l.from && l.to) out.set(l.from, [...(out.get(l.from) ?? []), i]);
  });

  // Cycle breaking: DFS back edges become recycling rails.
  const state = new Map<string, 1 | 2>();
  const topo: string[] = [];
  const visit = (id: string) => {
    state.set(id, 1);
    for (const i of out.get(id) ?? []) {
      const to = links[i].to!;
      if (state.get(to) === 1) back[i] = true;
      else if (!state.has(to)) visit(to);
    }
    state.set(id, 2);
    topo.unshift(id);
  };
  const hasIncoming = new Set(links.filter((_, i) => !back[i]).map((l) => l.to));
  for (const b of boxes) if (!hasIncoming.has(b.id) && !state.has(b.id)) visit(b.id);
  for (const b of boxes) if (!state.has(b.id)) visit(b.id);

  const forward = links.filter((l, i) => !back[i] && l.from && l.to) as Array<{ from: string; to: string }>;
  const rank = new Map(boxes.map((b) => [b.id, 0]));
  for (const id of topo) {
    for (const l of forward) if (l.from === id) rank.set(l.to, Math.max(rank.get(l.to)!, rank.get(id)! + 1));
  }
  // Pull late-consumed sources next to their first consumer.
  for (const b of boxes) {
    if (forward.some((l) => l.to === b.id)) continue;
    const next = forward.filter((l) => l.from === b.id).map((l) => rank.get(l.to)!);
    if (next.length) rank.set(b.id, Math.min(...next) - 1);
  }
  for (const b of boxes) b.rank = rank.get(b.id)!;

  // Backbone: heaviest path through the DAG.
  const score = new Map<string, number>();
  const prev = new Map<string, string>();
  const mass = new Map(boxes.map((b) => [b.id, 1 + Math.log1p(b.spec.weight ?? 0) + (b.width * b.height) / 1e5]));
  for (const id of topo) {
    let best = 0;
    for (const l of forward) {
      if (l.to === id && score.get(l.from)! > best) { best = score.get(l.from)!; prev.set(id, l.from); }
    }
    score.set(id, best + mass.get(id)!);
  }
  const backbone = new Set<string>();
  let tail: string | undefined = [...score].sort((a, b) => b[1] - a[1])[0]?.[0];
  while (tail) { backbone.add(tail); tail = prev.get(tail); }
  return { back, forward, backbone };
}

// ───────────────────────────── routing ─────────────────────────────

interface Routed { pts: Pt[]; from: string; to: string; color: string }
interface Candidate { pts: Pt[]; fromSide: Side; toSide: Side; cost: number }

function hitsNode(pts: Pt[], boxes: Box[], fromId: string, toId: string): number {
  let hits = 0;
  for (const b of boxes) {
    let r: Rect = b;
    let pad = 4;
    if (b.id === fromId || b.id === toId) {
      const round = b.spec.shape === 'circle';
      const mx = round ? b.width * 0.3 : Math.min(14, b.width * 0.3);
      const my = round ? b.height * 0.3 : Math.min(14, b.height * 0.3);
      r = { x: b.x + mx, y: b.y + my, width: b.width - mx * 2, height: b.height - my * 2 };
      pad = 2;
    }
    for (let i = 1; i < pts.length; i++) {
      if (overlap(segRect(pts[i - 1], pts[i]), r, pad)) { hits++; break; }
    }
  }
  return hits;
}

function wireCost(pts: Pt[], routed: Routed[], from: string, to: string, color: string): number {
  let cost = 0;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i];
    const horiz = Math.abs(a.y - b.y) < 0.5;
    const s = segRect(a, b);
    for (const r of routed) {
      const trunk = r.color === color && (r.from === from || r.to === to);
      for (let j = 1; j < r.pts.length; j++) {
        const c = r.pts[j - 1], d = r.pts[j];
        const otherHoriz = Math.abs(c.y - d.y) < 0.5;
        const t = segRect(c, d);
        if (horiz === otherHoriz) {
          const offset = horiz ? Math.abs(a.y - c.y) : Math.abs(a.x - c.x);
          const shared = horiz
            ? Math.min(s.x + s.width, t.x + t.width) - Math.max(s.x, t.x)
            : Math.min(s.y + s.height, t.y + t.height) - Math.max(s.y, t.y);
          if (shared > 1 && offset < 6 && !(trunk && offset < 0.5)) cost += 600;
        } else {
          const h = horiz ? s : t, v = horiz ? t : s;
          if (v.x > h.x + 1 && v.x < h.x + h.width - 1 && h.y > v.y + 1 && h.y < v.y + v.height - 1) cost += trunk ? 2 : 14;
        }
      }
    }
  }
  return cost;
}

const PORTS = [0, -0.25, 0.25, -0.38, 0.38, -0.13, 0.13];
const CHANNELS = [12, 19, 26, 33, 8, 42];

interface RouteCtx {
  boxes: Box[];
  groups: Rect[];
  routed: Routed[];
  top: number;
  bottom: number;
}

function route(
  ctx: RouteCtx, a: Rect & { id: string; spec?: NodeSpec }, b: Rect & { id: string; spec?: NodeSpec },
  edge: EdgeSpec, color: string, mode: { recycle: boolean; lane?: number; riser?: number; exit?: number }
): Candidate {
  const cx = (r: Rect) => r.x + r.width / 2;
  const cy = (r: Rect) => r.y + r.height / 2;
  const ports = (r: { spec?: NodeSpec }) => (r.spec?.shape === 'circle' ? [0] : PORTS);
  const ys = (r: Rect & { spec?: NodeSpec }) => ports(r).map((k) => cy(r) + k * r.height);
  const xs = (r: Rect & { spec?: NodeSpec }) => ports(r).map((k) => cx(r) + k * r.width);

  // Stubs: ways of leaving a box (first) toward a horizontal lane at height y.
  const toLane = (r: Rect & { spec?: NodeSpec }, y: number, dir: 1 | -1) => {
    const stubs: Array<{ pts: Pt[]; side: Side }> = [];
    const side: Side = y < cy(r) ? 'top' : 'bottom';
    for (const x of xs(r)) stubs.push({ side, pts: [{ x, y: side === 'top' ? r.y : r.y + r.height }, { x, y }] });
    for (const py of ys(r).slice(0, 3)) {
      for (const d of CHANNELS.slice(0, 4)) {
        const x = dir === 1 ? r.x + r.width + d : r.x - d;
        stubs.push({
          side: dir === 1 ? 'right' : 'left',
          pts: [{ x: dir === 1 ? r.x + r.width : r.x, y: py }, { x, y: py }, { x, y }],
        });
      }
    }
    return stubs;
  };

  let best: Candidate | undefined;
  const consider = (pts: Pt[], fromSide: Side, toSide: Side, bias = 0) => {
    const path = simplify(pts);
    if (path.length < 2) return;
    let len = 0;
    for (let i = 1; i < path.length; i++) len += Math.abs(path[i].x - path[i - 1].x) + Math.abs(path[i].y - path[i - 1].y);
    let cost = len * 0.04 + (path.length - 2) * 3 + bias;
    if (edge.fromSide !== 'auto' && edge.fromSide !== fromSide) cost += 400;
    if (edge.toSide !== 'auto' && edge.toSide !== toSide) cost += 400;
    if (best && cost >= best.cost) return;
    cost += hitsNode(path, ctx.boxes, a.id, b.id) * 1e6;
    cost += wireCost(path, ctx.routed, a.id, b.id, color);
    if (!best || cost < best.cost) best = { pts: path, fromSide, toSide, cost };
  };
  const viaLane = (laneY: number, bias: number) => {
    const forward = b.x >= a.x + a.width;
    const outs = toLane(a, laneY, forward || mode.recycle ? 1 : -1);
    const ins = toLane(b, laneY, -1);
    for (const o of outs) for (const i of ins) {
      const port = Math.abs(o.pts[0].x - cx(a)) * 0.02 + Math.abs(i.pts[0].x - cx(b)) * 0.02;
      consider([...o.pts, ...[...i.pts].reverse()], o.side, i.side, bias + port);
    }
  };

  if (mode.recycle && a.id === b.id) {
    // Self-iteration: leave and re-enter at two distinct points of the same face.
    const y = mode.lane!, base = a.y + a.height, out = cx(a) + a.width * 0.3, back = cx(a) - a.width * 0.3;
    return {
      pts: [{ x: out, y: base }, { x: out, y }, { x: back, y }, { x: back, y: base }],
      fromSide: 'bottom', toSide: 'bottom', cost: 0,
    };
  }
  if (mode.recycle) {
    viaLane(mode.lane!, 0);
    return best!;
  }

  if (mode.lane !== undefined) {
    // Shared track highway: riser out of the source, lane, smooth drop into the target.
    const y = mode.lane;
    const riser = mode.riser ?? a.x + a.width + 10;
    const py = mode.exit ?? cy(a);
    const head = [{ x: a.x + a.width, y: py }, { x: riser, y: py }, { x: riser, y }];
    for (const x of xs(b)) consider([...head, { x, y }, { x, y: b.y }], 'right', 'top', Math.abs(x - cx(b)) * 0.05);
    for (const d of CHANNELS) {
      for (const ty of ys(b)) consider([...head, { x: b.x - d, y }, { x: b.x - d, y: ty }, { x: b.x, y: ty }], 'right', 'left', 8);
    }
    if (best!.cost < 1e6) return best!;
    best = undefined;
    viaLane(y, 0);
    return best!;
  }

  // Straight run when the two boxes share a clear horizontal corridor.
  for (const y of [...ys(b), ...ys(a)]) {
    const fits = (r: Rect & { spec?: NodeSpec }) =>
      r.spec?.shape === 'circle' ? Math.abs(y - cy(r)) < 0.5 : y >= r.y + 4 && y <= r.y + r.height - 4;
    if (fits(a) && fits(b) && b.x > a.x + a.width) {
      consider([{ x: a.x + a.width, y }, { x: b.x, y }], 'right', 'left',
        (Math.abs(y - cy(a)) + Math.abs(y - cy(b))) * 0.03 - 8);
    }
  }
  for (const ay of ys(a)) for (const by of ys(b)) for (const d of CHANNELS) {
    for (const x of [a.x + a.width + d, b.x - d]) {
      if (x > a.x + a.width && x < b.x) {
        consider([{ x: a.x + a.width, y: ay }, { x, y: ay }, { x, y: by }, { x: b.x, y: by }], 'right', 'left',
          (Math.abs(ay - cy(a)) + Math.abs(by - cy(b))) * 0.03);
      }
    }
  }
  // Elbow into the top or bottom face.
  for (const ay of ys(a)) for (const x of xs(b)) {
    if (x > a.x + a.width + 6 && (ay < b.y - 8 || ay > b.y + b.height + 8)) {
      const above = ay < b.y;
      consider([{ x: a.x + a.width, y: ay }, { x, y: ay }, { x, y: above ? b.y : b.y + b.height }], 'right',
        above ? 'top' : 'bottom', Math.abs(x - cx(b)) * 0.03);
    }
  }
  // Stacked in one column: direct vertical.
  for (const x of [cx(a), cx(b)]) {
    if (x > Math.max(a.x, b.x) + 3 && x < Math.min(a.x + a.width, b.x + b.width) - 3) {
      if (a.y + a.height < b.y) consider([{ x, y: a.y + a.height }, { x, y: b.y }], 'bottom', 'top', -6);
      if (b.y + b.height < a.y) consider([{ x, y: a.y }, { x, y: b.y + b.height }], 'top', 'bottom', -6);
    }
  }
  if (!best || best.cost >= 500) {
    const span = union([a, b]);
    // Lanes clear group frames too, so wires never strike through a group label.
    const between = [...ctx.boxes, ...ctx.groups].filter((n) => n.x < span.x + span.width && n.x + n.width > span.x);
    const top = Math.min(a.y, b.y, ...between.map((n) => n.y));
    for (let k = 0; k < 6; k++) viaLane(top - 14 - k * 12, 10 + k);
    if (!best || best.cost >= 1e6) {
      viaLane(ctx.top - 16, 20);
      viaLane(ctx.bottom + 16, 22);
    }
  }
  return best!;
}

// ───────────────────────────── label placement ─────────────────────────────

/** Places a label beside the longest runs of a wire, avoiding modules, other labels and (softly) wires. */
function placeLabel(
  pts: Pt[], w: number, h: number, nodes: Rect[], taken: Rect[], wires: Pt[][],
  prefer: 'above' | 'below', at: 'middle' | 'start'
): Rect {
  const segs = pts.slice(1).map((b, i) => ({ a: pts[i], b, len: Math.hypot(b.x - pts[i].x, b.y - pts[i].y) }));
  segs.sort((p, q) => {
    const ph = Math.abs(p.a.y - p.b.y) < 0.5 ? 1 : 0, qh = Math.abs(q.a.y - q.b.y) < 0.5 ? 1 : 0;
    return qh - ph || q.len - p.len;
  });
  const fracs = at === 'start' ? [0, 0.08, 0.18, 0.3, 0.45, 0.6, 0.8] : [0.5, 0.35, 0.65, 0.2, 0.8, 0.08, 0.92];
  let best: { r: Rect; cost: number } | undefined;
  segs.forEach((s, si) => {
    const horiz = Math.abs(s.a.y - s.b.y) < 0.5;
    fracs.forEach((f, fi) => {
      for (const [si2, side] of (prefer === 'above' ? [-1, 1] : [1, -1]).entries()) {
        const px = s.a.x + (s.b.x - s.a.x) * f, py = s.a.y + (s.b.y - s.a.y) * f;
        const startX = at === 'start' ? Math.min(s.a.x, s.b.x) + 4 + f * s.len : px - w / 2;
        const r = horiz
          ? { x: startX, y: side < 0 ? py - h - 3 : py + 3, width: w, height: h }
          : { x: side < 0 ? px - w - 4 : px + 4, y: py - h / 2, width: w, height: h };
        let cost = si * 6 + fi * 2 + si2 * 5;
        cost += nodes.filter((n) => overlap(r, n, 2)).length * 1000;
        cost += taken.filter((t) => overlap(r, t, 2)).length * 1000;
        for (const wire of wires) for (let i = 1; i < wire.length; i++) {
          if (overlap(segRect(wire[i - 1], wire[i]), r, 0)) cost += 30;
        }
        if (!best || cost < best.cost) best = { r, cost };
      }
    });
  });
  // Last resort: walk downward from the preferred spot until the box is free.
  const r = { ...best!.r };
  if (best!.cost >= 1000) {
    while ([...nodes, ...taken].some((o) => overlap(r, o, 2))) r.y += 6;
  }
  return r;
}

// ───────────────────────────── graph layout ─────────────────────────────

function layoutGraph(spec: DiagramSpec): DiagramLayout {
  const dir = spec.direction ?? 'LR';
  const vertical = dir === 'TB' || dir === 'BT';
  const mirrored = dir === 'RL' || dir === 'BT';
  const maxWeight = Math.max(1, ...spec.nodes.map((n) => n.weight ?? 0));
  const nodeText: Record<string, NodeText[]> = {};
  const boxes: Box[] = spec.nodes.map((n) => {
    nodeText[n.id] = n.shape === 'circle' && !n.label ? [] : nodeLines(n);
    const s = nodeSize(n, nodeText[n.id], maxWeight);
    // Solve in flow space (u = main axis); transposed back at the end.
    return { id: n.id, spec: n, rank: 0, x: 0, y: 0, width: vertical ? s.height : s.width, height: vertical ? s.width : s.height };
  });
  const byId = new Map(boxes.map((b) => [b.id, b]));
  const groups = spec.groups ?? [];
  const groupById = new Map(groups.map((g) => [g.id, g]));
  const chain = (gid?: string) => {
    const out: string[] = [];
    while (gid && groupById.has(gid) && !out.includes(gid)) { out.push(gid); gid = groupById.get(gid)!.parent; }
    return out;
  };
  const members = (gid: string) => boxes.filter((b) => chain(b.spec.group).includes(gid));
  const resolve = (id: string, end: 'from' | 'to') => {
    if (byId.has(id)) return id;
    const m = members(id);
    return m.length ? m[end === 'from' ? m.length - 1 : 0].id : undefined;
  };
  const edges = (spec.edges ?? []).filter((e) => resolve(e.from, 'from') && resolve(e.to, 'to'));
  const { back, forward, backbone } = analyse(boxes, edges, resolve);

  const tracks = (spec.tracks ?? []).filter((t) => edges.some((e, i) => e.track === t.id && !back[i]));
  const trackColor = new Map(
    (spec.tracks ?? []).map((t, i) => [t.id, t.color ?? (t.role ? ROLE_WIRE[t.role] : TRACK_PALETTE[i % TRACK_PALETTE.length])])
  );
  const colors = edges.map((e) => {
    if (e.track && trackColor.has(e.track)) return trackColor.get(e.track)!;
    if (e.role) return ROLE_WIRE[e.role];
    const src = byId.get(resolve(e.from, 'from')!)!.spec;
    return src.role && src.role !== 'neutral' ? ROLE_WIRE[src.role] : HIGHWAY;
  });

  // Columns
  const ranks = [...new Set(boxes.map((b) => b.rank))].sort((a, b) => a - b);
  const columns = ranks.map((r) => boxes.filter((b) => b.rank === r));
  boxes.forEach((b) => (b.rank = ranks.indexOf(b.rank)));
  const nodeGap = spec.spacing?.node ?? 24;
  const centreY = new Map<string, number>();
  columns.forEach((col) => {
    const bary = (b: Box) => {
      const n = forward.filter((l) => l.to === b.id && centreY.has(l.from)).map((l) => centreY.get(l.from)!);
      return n.length ? n.reduce((s, v) => s + v, 0) / n.length : 0;
    };
    col.sort((a, b) => bary(a) - bary(b));
    const spine = col.findIndex((b) => backbone.has(b.id));
    const stack = (list: Box[], from: number, sign: 1 | -1) => {
      let edge = from;
      for (const b of list) {
        b.y = sign === 1 ? edge + nodeGap : edge - nodeGap - b.height;
        edge = sign === 1 ? b.y + b.height : b.y;
      }
    };
    if (spine >= 0) {
      const main = col[spine];
      main.y = -main.height / 2;
      const others = col.filter((_, i) => i !== spine);
      // Side inputs sit above the spine first, then alternate below.
      stack(others.filter((_, i) => i % 2 === 0), main.y, -1);
      stack(others.filter((_, i) => i % 2 === 1), main.y + main.height, 1);
    } else {
      const total = col.reduce((s, b) => s + b.height, 0) + nodeGap * (col.length - 1);
      let y = -total / 2;
      for (const b of col) { b.y = y; y += b.height + nodeGap; }
      // A lone side node must not sit on the spine that skips past its column.
      if (col.length === 1 && backbone.size) col[0].y = -col[0].height - nodeGap;
    }
    col.forEach((b) => centreY.set(b.id, b.y + b.height / 2));
  });

  const pad = (gid: string) => groupById.get(gid)?.padding ?? 14;
  const baseGap = spec.spacing?.layer ?? 40;
  let x = 0;
  columns.forEach((col, r) => {
    const w = Math.max(...col.map((b) => b.width));
    col.forEach((b) => (b.x = x + (w - b.width) / 2));
    x += w;
    const next = columns[r + 1];
    if (!next) return;
    let gap = baseGap;
    edges.forEach((e, i) => {
      if (back[i]) return;
      const a = byId.get(resolve(e.from, 'from')!)!, b = byId.get(resolve(e.to, 'to')!)!;
      if (a.rank !== r || b.rank !== r + 1 || !e.label) return;
      gap = Math.max(gap, (vertical ? SIZE.edge * 2.4 : measureRichLine(e.label, SIZE.edge).width + 20));
    });
    for (const t of tracks) {
      if (edges.some((e) => e.track === t.id && byId.get(resolve(e.from, 'from')!)!.rank === r)) {
        gap = Math.max(gap, baseGap + 8 * tracks.length);
      }
    }
    // Room for group padding on either side of this gutter.
    let groupPad = 0;
    for (const g of groups) {
      const m = members(g.id);
      if (!m.length) continue;
      if (Math.max(...m.map((b) => b.rank)) === r || Math.min(...m.map((b) => b.rank)) === r + 1) groupPad += pad(g.id);
    }
    x += gap + groupPad;
  });

  // Groups, deepest first so parents enclose children; push foreign modules out.
  const depthOf = (id: string) => chain(id).length - 1;
  const ordered = [...groups].filter((g) => members(g.id).length).sort((a, b) => depthOf(b.id) - depthOf(a.id));
  const groupRects = new Map<string, Rect>();
  const computeGroups = () => {
    for (const g of ordered) {
      const inner = union([
        ...boxes.filter((b) => b.spec.group === g.id),
        ...ordered.filter((c) => c.parent === g.id && groupRects.has(c.id)).map((c) => groupRects.get(c.id)!),
      ]);
      const p = pad(g.id);
      const head = g.label || g.repeat ? 18 : 0;
      const labelW = measureRichLine([g.label, g.repeat].filter(Boolean).join(' '), SIZE.sub).width + 16;
      const width = Math.max(inner.width + p * 2, vertical ? 0 : labelW);
      groupRects.set(g.id, vertical
        ? { x: inner.x - p - head, y: inner.y - p, width: inner.width + p * 2 + head, height: Math.max(inner.height + p * 2, labelW) }
        : { x: inner.x + inner.width / 2 - width / 2, y: inner.y - p - head, width, height: inner.height + p * 2 + head });
    }
  };
  for (let pass = 0; pass < 12; pass++) {
    computeGroups();
    let moved = false;
    for (const g of ordered) {
      const r = groupRects.get(g.id)!;
      const inside = new Set(members(g.id).map((b) => b.id));
      for (const b of boxes) {
        if (inside.has(b.id) || !overlap(r, b, 4)) continue;
        b.y = b.y + b.height / 2 < r.y + r.height / 2 ? r.y - b.height - 10 : r.y + r.height + 10;
        while (boxes.some((o) => o !== b && overlap(o, b, 4))) b.y += b.y < r.y ? -8 : 8;
        moved = true;
      }
      for (const other of ordered) {
        if (other === g || chain(g.id).includes(other.id) || chain(other.id).includes(g.id)) continue;
        const o = groupRects.get(other.id)!;
        if (overlap(r, o, 2) && r.y <= o.y) {
          const dy = r.y + r.height - o.y + 12;
          members(other.id).forEach((b) => (b.y += dy));
          computeGroups();
          moved = true;
        }
      }
    }
    if (!moved) break;
  }
  computeGroups();

  // Routing
  const rects: Rect[] = [...boxes, ...groupRects.values()];
  const all = union(rects);
  const ctx: RouteCtx = { boxes, groups: [...groupRects.values()], routed: [], top: all.y, bottom: all.y + all.height };
  const endpoint = (id: string) => byId.get(id) ?? { id, ...groupRects.get(id)! };
  const rankOf = (id: string, end: 'from' | 'to') => byId.get(resolve(id, end)!)!.rank;
  const lanes = tracks.filter((t) => edges.some((e, i) => !back[i] && e.track === t.id && rankOf(e.to, 'to') - rankOf(e.from, 'from') > 1));
  const laneY = new Map(lanes.map((t, i) => [t.id, all.y - 18 - (lanes.length - 1 - i) * 22]));
  const results = new Array<Candidate>(edges.length);
  const span = (i: number) => rankOf(edges[i].to, 'to') - rankOf(edges[i].from, 'from');
  const idx = edges.map((_, i) => i);
  const onSpine = (i: number) => backbone.has(edges[i].from) && backbone.has(edges[i].to);
  const commit = (i: number, c: Candidate) => {
    results[i] = c;
    ctx.routed.push({ pts: c.pts, from: edges[i].from, to: edges[i].to, color: colors[i] });
  };

  // Short spine links first (they earn the straight corridors), then side links, highways, recycling.
  const isLane = (i: number) => Boolean(edges[i].track && laneY.has(edges[i].track!) && span(i) > 1);
  const direct = idx.filter((i) => !back[i] && !isLane(i))
    .sort((a, b) => Number(onSpine(b)) - Number(onSpine(a)) || span(a) - span(b));
  for (const i of direct) {
    commit(i, route(ctx, endpoint(edges[i].from), endpoint(edges[i].to), edges[i], colors[i], { recycle: false }));
  }
  for (const i of idx.filter((i) => !back[i] && isLane(i)).sort((a, b) => span(b) - span(a))) {
    const a = endpoint(edges[i].from);
    const own = lanes.filter((t) => edges.some((e) => e.track === t.id && e.from === edges[i].from));
    const k = own.findIndex((t) => t.id === edges[i].track);
    commit(i, route(ctx, a, endpoint(edges[i].to), edges[i], colors[i], {
      recycle: false,
      lane: laneY.get(edges[i].track!)!,
      riser: a.x + a.width + 8 + k * 8,
      exit: a.y + (a.height * (k + 1)) / (own.length + 1),
    }));
  }
  let rail = Math.max(ctx.bottom, ...ctx.routed.flatMap((r) => r.pts.map((p) => p.y))) + 16;
  for (const i of idx.filter((i) => back[i]).sort((a, b) => Math.abs(span(a)) - Math.abs(span(b)))) {
    const c = route(ctx, endpoint(edges[i].from), endpoint(edges[i].to), edges[i], colors[i], { recycle: true, lane: rail });
    commit(i, c);
    rail += 27;
  }

  // Flow space → screen space
  const flipEnd = union([...rects, ...results.flatMap((r) => r.pts.map((p) => ({ x: p.x, y: p.y, width: 0, height: 0 })))]);
  const mx = (u: number) => (mirrored ? flipEnd.x * 2 + flipEnd.width - u : u);
  const pt = (p: Pt): Pt => (vertical ? { x: p.y, y: mx(p.x) } : { x: mx(p.x), y: p.y });
  const rect = (r: Rect): Rect => {
    const u = mirrored ? mx(r.x + r.width) : r.x;
    return vertical ? { x: r.y, y: u, width: r.height, height: r.width } : { x: u, y: r.y, width: r.width, height: r.height };
  };
  const side = (s: Side): Side => {
    const m: Side = mirrored && (s === 'left' || s === 'right') ? (s === 'left' ? 'right' : 'left') : s;
    if (!vertical) return m;
    return ({ left: 'top', right: 'bottom', top: 'left', bottom: 'right' } as const)[m];
  };

  const nodes: PositionedNode[] = boxes.map((b) => ({ spec: b.spec, ...rect(b), isManual: false }));
  const pGroups: PositionedGroup[] = [...ordered].reverse().map((g) => ({ spec: g, ...rect(groupRects.get(g.id)!), depth: depthOf(g.id) }));
  const wires = results.map((r) => r.pts.map(pt));
  const taken: Rect[] = pGroups
    .filter((g) => g.spec.label)
    .map((g) => ({ x: g.x + 4, y: g.y + 3, width: measureRichLine(g.spec.label, SIZE.sub).width + 8, height: 14 }));

  const trackMarks: TrackMark[] = [];
  for (const t of tracks) {
    const i = idx.find((i) => !back[i] && edges[i].track === t.id && isLane(i)) ?? idx.find((i) => edges[i].track === t.id)!;
    const glyph = t.glyph ?? 'none';
    const gw = glyph === 'none' ? 0 : glyph === 'strip' ? 27 : 13;
    const w = measureRichLine(t.label, SIZE.edge).width + gw + 2;
    let path = wires[i];
    if (isLane(i)) {
      const lane = vertical ? pt({ x: 0, y: laneY.get(t.id)! }).x : laneY.get(t.id)!;
      const on = path.slice(1).map((b, k) => [path[k], b])
        .find(([a, b]) => Math.abs((vertical ? a.x : a.y) - lane) < 0.5 && Math.abs((vertical ? b.x : b.y) - lane) < 0.5);
      if (on) path = on;
    }
    const box = placeLabel(path, w, 13, nodes, taken, wires, 'above', 'start');
    taken.push(box);
    trackMarks.push({ ...box, label: t.label, color: trackColor.get(t.id)!, glyph });
  }

  const pEdges: PositionedEdge[] = edges.map((e, i) => {
    const recycle = back[i];
    const label = e.label ?? (e.recycle ? 'Recycling' : undefined);
    let labelBox: Rect | undefined;
    if (label) {
      const m = measureRichLine(label, SIZE.edge);
      labelBox = placeLabel(wires[i], m.width + 4, Math.max(13, m.height), nodes, taken, wires,
        recycle ? 'below' : 'above', 'middle');
      taken.push(labelBox);
    }
    return {
      index: i,
      id: e.id ?? `e${i}`,
      spec: { ...e, label, recycle },
      points: wires[i],
      fromSide: side(results[i].fromSide),
      toSide: side(results[i].toSide),
      labelBox,
    };
  });

  // Fit canvas
  const everything = union([
    ...nodes, ...pGroups, ...taken,
    ...pEdges.flatMap((e) => e.points.map((p) => ({ x: p.x - 4, y: p.y - 4, width: 8, height: 8 }))),
  ]);
  const margin = spec.padding ?? 32;
  const titleM = spec.title ? measureRichLine(spec.title, SIZE.title, true) : undefined;
  const headerHeight = titleM ? Math.ceil(titleM.height) + 12 : 0;
  const legend = spec.wireLegend ?? [];
  const legendW = legend.reduce((s, l) => s + measureRichLine(l.label, SIZE.edge).width + 42, 0);
  const width = Math.ceil(Math.max(everything.width, titleM?.width ?? 0, legendW) + margin * 2);
  const height = Math.ceil(everything.height + margin * 2 + headerHeight + (legend.length ? 22 : 0));
  const dx = margin - everything.x, dy = margin + headerHeight - everything.y;
  const shift = <T extends { x: number; y: number }>(o: T) => { o.x += dx; o.y += dy; };
  nodes.forEach(shift);
  pGroups.forEach(shift);
  trackMarks.forEach(shift);
  for (const e of pEdges) {
    e.points = e.points.map((p) => ({ x: p.x + dx, y: p.y + dy }));
    if (e.labelBox) shift(e.labelBox);
  }

  const data: NatureData = { nodeText, edgeColors: colors, trackMarks };
  return {
    system: 'nature-editorial',
    systemData: data as unknown as Record<string, unknown>,
    spec, width, height, offsetX: dx, offsetY: dy, headerHeight,
    nodes, groups: pGroups, edges: pEdges,
    nodeMap: new Map(nodes.map((n) => [n.spec.id, n])),
    groupMap: new Map(pGroups.map((g) => [g.spec.id, g])),
  };
}

// ───────────────────────────── entry points ─────────────────────────────

function layoutSingle(spec: DiagramSpec): DiagramLayout {
  return spec.plot ? computeNaturePlot(spec) : layoutGraph(spec);
}

function subSpec(root: DiagramSpec, panel: PanelSpec): DiagramSpec {
  return {
    system: 'nature-editorial',
    theme: 'nature',
    direction: panel.direction ?? root.direction,
    padding: 8,
    spacing: panel.spacing ?? root.spacing,
    widthMode: 'auto',
    tracks: panel.tracks ?? root.tracks,
    wireLegend: panel.wireLegend,
    groups: panel.groups ?? [],
    nodes: panel.nodes ?? [],
    edges: panel.edges ?? [],
    plot: panel.plot,
  };
}

/** Frameless editorial grid: bold lower-case anchors and white gutters. */
function layoutPanelGrid(spec: DiagramSpec): DiagramLayout {
  const panels = spec.panels!;
  const cfg = spec.panelLayout;
  const gap = Math.max(cfg?.gap ?? 28, 28);
  const columns = Math.min(cfg?.columns ?? (panels.length <= 3 ? panels.length : 2), panels.length);
  const labelStyle = cfg?.labelStyle ?? 'lower-bold';
  let row = 0, col = 0;
  const items = panels.map((panel, index) => {
    const colSpan = Math.min(columns, panel.colSpan ?? 1);
    if (col + colSpan > columns) { row++; col = 0; }
    const item = { panel, index, row, col, colSpan, layout: layoutSingle(subSpec(spec, panel)) };
    col += colSpan;
    return item;
  });
  const header = 20;
  const colW = Array.from({ length: columns }, (_, c) =>
    Math.max(0, ...items.filter((i) => i.colSpan === 1 && i.col === c).map((i) => i.layout.width)));
  const fallback = Math.max(240, ...colW, ...items.map((i) => i.layout.width / i.colSpan));
  colW.forEach((w, c) => { if (!w) colW[c] = fallback; });
  for (const i of items) {
    const have = colW.slice(i.col, i.col + i.colSpan).reduce((a, b) => a + b, 0) + gap * (i.colSpan - 1);
    const need = Math.max(i.layout.width, i.panel.title ? measureRichLine(i.panel.title, 12).width + 24 : 0);
    for (let k = 0; need > have && k < i.colSpan; k++) colW[i.col + k] += (need - have) / i.colSpan;
  }
  const rows = items[items.length - 1].row + 1;
  const rowH = Array.from({ length: rows }, (_, r) =>
    Math.max(...items.filter((i) => i.row === r).map((i) => i.layout.height + header)));
  const pad = spec.padding ?? 32;
  const titleH = spec.title ? 28 : 0;
  const captionH = spec.caption ? 30 : 0;
  const at = (sizes: number[], n: number) => sizes.slice(0, n).reduce((a, b) => a + b, 0) + gap * n;
  const gridW = at(colW, columns) - gap;
  const gridH = at(rowH, rows) - gap;
  const textW = Math.max(
    spec.title ? measureRichLine(spec.title, SIZE.title, true).width : 0,
    spec.caption ? measureRichLine(spec.caption, SIZE.sub).width : 0);
  const width = Math.ceil(Math.max(gridW, textW) + pad * 2);
  const height = Math.ceil(gridH + pad * 2 + titleH + captionH);
  const positioned = items.map((i) => {
    const x = pad + at(colW, i.col), y = pad + titleH + at(rowH, i.row);
    const w = at(colW.slice(i.col), i.colSpan) - gap;
    const badge = i.panel.label ?? (labelStyle === 'none' ? '' : String.fromCharCode((labelStyle.startsWith('upper') ? 65 : 97) + (i.index % 26)));
    return {
      index: i.index, id: i.panel.id ?? `panel_${i.index + 1}`, badge, spec: i.panel,
      row: i.row, col: i.col, colSpan: i.colSpan, x, y, width: w, height: rowH[i.row], headerHeight: header,
      contentX: x + (i.panel.plot ? 0 : Math.max(0, (w - i.layout.width) / 2)), contentY: y + header, layout: i.layout,
    };
  });
  return {
    system: 'nature-editorial',
    spec, width, height, offsetX: 0, offsetY: 0, headerHeight: titleH,
    panels: {
      columns, gap, labelStyle, labelPosition: 'top', frame: 'none', alignHeights: cfg?.alignHeights ?? true,
      captionY: spec.caption ? height - pad - 8 : undefined, panels: positioned,
    },
    nodes: [], groups: [], edges: [], nodeMap: new Map(), groupMap: new Map(),
  };
}

export async function layoutNature(spec: DiagramSpec): Promise<DiagramLayout> {
  const { spec: norm, audit } = enforceNatureStyle(spec);
  const layout = norm.panels?.length ? layoutPanelGrid(norm) : layoutSingle(norm);
  return { ...layout, styleAudit: audit };
}
