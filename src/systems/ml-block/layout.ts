/**
 * Stack & column layout for ml-block. Nodes are ranked into shared rows, grouped into columns,
 * and wired with three deterministic route families (spine, left residual rail, right conditioning
 * bus). Any route that would cross a box falls back to an orthogonal A* router.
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
export interface MlSystemData {
  [key: string]: unknown;
  titles: TextItem[];
  repeats: TextItem[];
  nestedLabels: TextItem[];
  zones: string[];
  title?: TextItem;
  caption: TextItem[];
  plotSvg?: string;
}

type Pt = { x: number; y: number };
type Side = 'top' | 'bottom' | 'left' | 'right';
type EdgeKind = 'plain' | 'residual' | 'cond';
interface Plan { spec: EdgeSpec; index: number; kind: EdgeKind; unit: number; railX?: number; label?: string }
interface Item { spec: NodeSpec; unit: number; rank: number; side: boolean; w: number; h: number; x: number }
interface Unit { group?: GroupSpec; items: Item[]; extraLeft: number; extraRight: number; left: number; right: number; offset: number; busX: number }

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
  return { w: Math.ceil(textW + 26 + taper), h: Math.ceil(Math.max(GEO.pillHeight, textH + 16)) };
}

export function tokenCount(n: NodeSpec): number {
  return Math.min(64, n.tokens?.length || 4);
}

export async function layoutMlBlock(input: DiagramSpec): Promise<DiagramLayout> {
  const { spec, audit } = normalizeSpec(input);
  if (spec.panels?.length) throw new Error('ml-block lays out one panel at a time; compose panels outside the system.');

  const data: MlSystemData = { titles: [], repeats: [], nestedLabels: [], zones: [], caption: [] };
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

  const groups = new Map(spec.groups.map((g) => [g.id, g]));
  const chain = (id?: string): string[] => {
    const out: string[] = [];
    for (let c = id; c && groups.has(c) && !out.includes(c); c = groups.get(c)!.parent) out.push(c);
    return out;
  };
  const inGroup = (n: NodeSpec, gid: string) => chain(n.group).includes(gid);
  const members = (gid: string) => spec.nodes.filter((n) => inGroup(n, gid));
  const depthOf = (gid: string) => chain(gid).length - 1;
  const used = spec.groups.filter((g) => members(g.id).length > 0);

  // ---------- 1. Columns ----------
  let unitGroups: GroupSpec[] = used.filter((g) => !g.parent);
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
    items: [], extraLeft: 0, extraRight: 0, left: 0, right: 0, offset: 0, busX: 0,
  }));
  const items = new Map<string, Item>();
  for (const n of spec.nodes) {
    const item: Item = { spec: n, unit: unitOf.get(n.id)!, rank: 0, side: false, x: 0, ...naturalSize(n) };
    items.set(n.id, item);
    units[item.unit].items.push(item);
  }

  // ---------- 2. Side (conditioning) lanes and ranks ----------
  const condRail = (e: EdgeSpec) => e.rail === 'cond' || e.rail === 'right';
  const resRail = (e: EdgeSpec) => e.rail === 'residual' || e.rail === 'left';
  const intra = spec.edges.filter((e) => items.has(e.from) && items.has(e.to) && items.get(e.from)!.unit === items.get(e.to)!.unit && e.from !== e.to);
  for (const item of items.values()) {
    const out = intra.filter((e) => e.from === item.spec.id);
    if (!out.length) continue;
    const explicit = out.every(condRail);
    const named = /condition|timestep|adaln|context|prompt|\bmlp\b/i.test(item.spec.label)
      && new Set(out.map((e) => e.to)).size >= 2 && !out.some(resRail);
    if (explicit || named) item.side = true;
  }
  for (let changed = true; changed; ) {
    changed = false;
    for (const item of items.values()) {
      if (item.side) continue;
      const out = intra.filter((e) => e.from === item.spec.id);
      const hasIn = intra.some((e) => e.to === item.spec.id);
      if (out.length && !hasIn && out.every((e) => items.get(e.to)!.side)) {
        item.side = true;
        changed = true;
      }
    }
  }
  for (const u of units) if (u.items.length && u.items.every((i) => i.side)) u.items.forEach((i) => (i.side = false));

  const rankEdges = intra.filter((e) => !e.recycle && !(items.get(e.from)!.side && !items.get(e.to)!.side));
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
  for (const u of units) if (!intra.some((e) => items.get(e.from)!.unit === units.indexOf(u))) u.items.forEach((it, i) => (it.rank = i));
  // Outsiders that share rows with a group are pushed to the side lane so the group box cannot swallow them.
  for (const g of used) {
    const inside = members(g.id).map((n) => items.get(n.id)!);
    const lo = Math.min(...inside.map((i) => i.rank));
    const hi = Math.max(...inside.map((i) => i.rank));
    for (const it of units[inside[0].unit].items) {
      if (!inGroup(it.spec, g.id) && it.rank >= lo && it.rank <= hi) it.side = true;
    }
  }

  // ---------- 3. Edge classification ----------
  const plans: Plan[] = spec.edges.map((e, index) => {
    const a = items.get(e.from);
    const b = items.get(e.to);
    let kind: EdgeKind = 'plain';
    const same = a && b && a.unit === b.unit && a !== b;
    if (same) {
      if (condRail(e) || (a.side && !b.side)) kind = 'cond';
      else if (resRail(e) || (!a.side && !b.side && b.rank - a.rank >= 2)) kind = 'residual';
    }
    const step = e.step === undefined ? '' : `(${e.step})`;
    const label = [step, e.label ?? ''].filter(Boolean).join(' ') || undefined;
    return { spec: e, index, kind, unit: a?.unit ?? 0, label };
  });

  // A single stack with layers outside the zone gets an inside header instead of a caption below.
  const headed = (g: GroupSpec) => Boolean(g.label) && (depthOf(g.id) > 0 || (!multi && spec.nodes.some((n) => !inGroup(n, g.id))));

  // ---------- 4. Width lock and rows ----------
  const rankCount = Math.max(0, ...[...items.values()].map((i) => i.rank)) + 1;
  const rowsOf = (u: Unit, r: number, side: boolean) => u.items.filter((i) => i.rank === r && i.side === side);
  const nestedKey = (n: NodeSpec, u: Unit) => chain(n.group).filter((g) => g !== u.group?.id).join('/');
  const rowGap = (a: Item, b: Item, u: Unit) => (nestedKey(a.spec, u) === nestedKey(b.spec, u) ? GEO.rowGapX : GEO.groupGapX);

  units.forEach((u) => {
    const main = u.items.filter((i) => !i.side && isFlexible(i.spec));
    const lock = Math.max(GEO.minPillWidth, ...main.map((i) => i.w));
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
      if (!next || !(branched.has(next) || next.x + next.w / 2 !== 0)) continue;
      if (isFlexible(row[0].spec) && branched.has(next)) row[0].w = Math.max(cell, next.w);
      row[0].x = next.x + (next.w - row[0].w) / 2;
    }
  });
  const halfAt = (u: Unit, lo: number, hi: number) =>
    Math.max(0, ...u.items.filter((i) => !i.side && i.rank >= lo && i.rank <= hi).map((i) => Math.max(-i.x, i.x + i.w)));

  // ---------- 5. Rails and buses ----------
  units.forEach((u, ui) => {
    const res = plans.filter((p) => p.unit === ui && p.kind === 'residual').map((p) => {
      const a = items.get(p.spec.from)!.rank;
      const b = items.get(p.spec.to)!.rank;
      return { p, lo: Math.min(a, b), hi: Math.max(a, b), track: 0 };
    });
    res.sort((a, b) => a.hi - a.lo - (b.hi - b.lo) || a.lo - b.lo);
    res.forEach((cur, k) => {
      const busy = new Set(res.slice(0, k).filter((o) => o.lo < cur.hi && cur.lo < o.hi).map((o) => o.track));
      while (busy.has(cur.track)) cur.track++;
      cur.p.railX = -halfAt(u, cur.lo, cur.hi) - GEO.railOffset - cur.track * GEO.railStep;
    });

    const mainHalf = halfAt(u, 0, rankCount);
    const conds = plans.filter((p) => p.unit === ui && p.kind === 'cond');
    const sides = u.items.filter((i) => i.side);
    const labelW = Math.max(0, ...conds.map((p) => (p.label ? textWidth(p.label, TYPE.edge) : 0)));
    const sideW = Math.max(0, ...sides.map((i) => i.w));
    const outsider = u.group && sides.some((i) => !inGroup(i.spec, u.group!.id)) ? GEO.zonePad + 8 : 0;
    u.busX = mainHalf + Math.max(36, labelW + 22, sideW / 2 + 16 + outsider);
    for (let r = 0; r < rankCount; r++) {
      let x = u.busX - sideW / 2;
      for (const i of rowsOf(u, r, true)) {
        i.x = x + (sideW - i.w) / 2;
        x += sideW + GEO.rowGapX;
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
    for (const i of sides) right = Math.max(right, i.x + i.w);

    const inUnit = used.filter((g) => u.items.some((i) => inGroup(i.spec, g.id)));
    const depthPad = Math.max(0, ...u.items.map((i) => chain(i.spec.group).reduce((s, g) => s + (depthOf(g) ? GEO.nestedPad : GEO.zonePad), 0)));
    left -= depthPad;
    right += depthPad;
    for (const g of inUnit) {
      if (headed(g)) left = Math.min(left, -textWidth(g.label, TYPE.group, true) - 18);
    }
    const repeatW = inUnit.filter((g) => g.repeat).reduce((s, g) => s + textWidth(g.repeat!, TYPE.repeat) + 14, 0);
    left -= repeatW;
    const titleW = u.group?.label && !headed(u.group) ? textWidth(u.group.label, TYPE.column) + 8 : 0;
    const mid = (left + repeatW + right) / 2;
    u.left = Math.min(left, mid - titleW / 2);
    u.right = Math.max(right, mid + titleW / 2);
  });

  const crossUnit = plans.some((p) => items.get(p.spec.from)?.unit !== items.get(p.spec.to)?.unit);
  let cursor = 0;
  for (const u of units) {
    u.offset = cursor - u.left;
    cursor += u.right - u.left + GEO.columnGap + (crossUnit ? 16 : 0);
  }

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
      if (p.kind === 'plain' && touches && Math.abs(a.x + a.w / 2 - b.x - b.w / 2) > 1) gap = Math.max(gap, GEO.gapBranch);
      if (p.kind === 'plain' && touches && p.label) gap = Math.max(gap, 30);
    }
    let boundary = 0;
    for (const u of units) {
      let need = 0;
      for (const g of used) {
        const ranks = u.items.filter((i) => inGroup(i.spec, g.id)).map((i) => i.rank);
        if (!ranks.length) continue;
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
  for (const p of plans) if (p.railX !== undefined) p.railX += units[p.unit].offset;

  // ---------- 7. Group boxes, multipliers, captions ----------
  const groupMap = new Map<string, PositionedGroup>();
  const repeatBox = new Map<string, TextItem>();
  for (const g of [...used].sort((a, b) => depthOf(b.id) - depthOf(a.id))) {
    const boxes: Box[] = [
      ...nodes.filter((n) => n.spec.group === g.id),
      ...used.filter((c) => c.parent === g.id).flatMap((c) => [groupMap.get(c.id)!, ...(repeatBox.has(c.id) ? [repeatBox.get(c.id)!] : [])]),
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
      if (b.y < a.y) branchFloor = Math.max(branchFloor, a.y - 6);
      else branchCeil = Math.min(branchCeil, a.y + a.height + 6);
    }
    const nested = depthOf(g.id) > 0;
    const pad = nested ? GEO.nestedPad : GEO.zonePad;
    let x0 = Math.min(...xs) - pad;
    const x1 = Math.max(...xs) + pad;
    let y0 = Math.min(branchCeil, Math.min(...boxes.map((b) => b.y)) - pad);
    let y1 = Math.max(branchFloor, Math.max(...boxes.map((b) => b.y + b.height)) + pad);
    if (headed(g)) {
      if (tb) y1 += GEO.nestedLabel;
      else y0 -= GEO.nestedLabel;
      const u = units[items.get(members(g.id)[0].id)!.unit];
      const w = textWidth(g.label, TYPE.group, true);
      x0 = Math.min(x0, u.offset - w - 18);
      data.nestedLabels.push({ text: g.label, fontSize: TYPE.group, groupId: g.id, x: x0 + 8, y: tb ? y1 - 19 : y0 + 4, width: w, height: 15 });
    }
    groupMap.set(g.id, { spec: g, x: x0, y: y0, width: x1 - x0, height: y1 - y0, depth: depthOf(g.id) });
    if (g.repeat) {
      const w = textWidth(g.repeat, TYPE.repeat);
      const item = { text: g.repeat, fontSize: TYPE.repeat, groupId: g.id, x: x0 - w - 10, y: (y0 + y1) / 2 - 13, width: w, height: 26 };
      repeatBox.set(g.id, item);
      data.repeats.push(item);
    }
  }
  const zones = used.filter((g) => depthOf(g.id) === 0);
  data.zones = unitGroups.map((g) => g.id);
  if (multi && !loose.length && spec.nodes.every((n) => n.group)) {
    const boxes = unitGroups.map((g) => groupMap.get(g.id)!);
    const top = Math.min(...boxes.map((b) => b.y));
    const bottom = Math.max(...boxes.map((b) => b.y + b.height));
    for (const b of boxes) {
      b.y = top;
      b.height = bottom - top;
    }
  }
  const contentBottom = Math.max(...nodes.map((n) => n.y + n.height), ...[...groupMap.values()].map((g) => g.y + g.height));
  const titled = [...unitGroups, ...zones.filter((z) => !unitGroups.includes(z))];
  for (const g of titled) {
    if (!g.label || headed(g)) continue;
    const box = groupMap.get(g.id)!;
    const w = textWidth(g.label, TYPE.column);
    const wrapper = !unitGroups.includes(g);
    data.titles.push({ text: g.label, fontSize: TYPE.column, groupId: g.id, x: box.x + box.width / 2 - w / 2, y: contentBottom + (wrapper ? 30 : 9), width: w, height: 19 });
  }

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
  for (const edge of edges) {
    if (!edge.spec.label) continue;
    const m = measureRichLine(edge.spec.label, TYPE.edge);
    const tap = plans[edge.index]?.kind === 'cond';
    edge.labelBox = placeLabel(edge.points, m.width + 4, m.height, tap, taken, edges);
    taken.push(edge.labelBox);
  }

  // ---------- 10. Normalize to canvas coordinates ----------
  const all: Box[] = [
    ...nodes, ...groupMap.values(), ...fixed, ...edges.flatMap((e) => (e.labelBox ? [e.labelBox] : [])),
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
  for (const b of [...nodes, ...groupMap.values(), ...fixed, ...edges.flatMap((e) => (e.labelBox ? [e.labelBox] : []))]) {
    b.x += dx;
    b.y += dy;
  }
  for (const e of edges) e.points = e.points.map((pt) => ({ x: pt.x + dx, y: pt.y + dy }));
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

function anchor(b: PositionedNode | PositionedGroup, side: Side): Pt {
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
    const t = anchor(b, 'left');
    const forwardFlow = tb ? !up : up;
    if (!forwardFlow) return [anchor(a, 'left'), { x: p.railX, y: cy(a) }, { x: p.railX, y: t.y }, t];
    const s = anchor(a, exit);
    const branch = s.y + (up ? -14 : 14);
    return [s, { x: s.x, y: branch }, { x: p.railX, y: branch }, { x: p.railX, y: t.y }, t];
  }
  if (p.kind === 'cond' && p.railX !== undefined) {
    const t = anchor(b, 'right');
    if (Math.abs(cy(a) - t.y) < 1) return [anchor(a, 'left'), t];
    if (Math.abs(cx(a) - p.railX) < a.width / 2) {
      const s = { x: p.railX, y: anchor(a, exit).y };
      return [s, { x: p.railX, y: t.y }, t];
    }
    return [anchor(a, 'right'), { x: p.railX, y: cy(a) }, { x: p.railX, y: t.y }, t];
  }
  if (Math.abs(cy(a) - cy(b)) < 1) {
    return cx(b) > cx(a) ? [anchor(a, 'right'), anchor(b, 'left')] : [anchor(a, 'left'), anchor(b, 'right')];
  }
  const s = anchor(a, exit);
  const t = anchor(b, entry);
  const boxy = (n: PositionedNode | PositionedGroup) => !('isManual' in n) || n.spec.kind === undefined || n.spec.kind === 'default';
  if (boxy(b) && Math.abs(s.x - cx(b)) < b.width / 2 - 12) t.x = s.x;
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
  const starts = sides.map((s) => ({ port: anchor(a, s), at: stub(anchor(a, s), s) }));
  const ends = sides.map((s) => ({ port: anchor(b, s), at: stub(anchor(b, s), s) }));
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
