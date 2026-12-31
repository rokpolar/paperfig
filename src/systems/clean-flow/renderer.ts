import type { DiagramLayout, PositionedEdge, PositionedGroup, PositionedNode } from '../../core/schema';
import { escapeXml, fmt, measureRichLine, parseRichSegments, renderRichLineSvg, sanitizeSvgColor } from '../../core/math';
import type { SystemRenderOptions } from '../types';
import {
  PILL_H, STEP_D, TABLE, simplify, strataHeight,
  type Box, type CleanFlowData, type HeaderText, type LegendItem, type Pt, type StageHeader,
} from './layout';
import { renderCleanPlot } from './plot';
import { COLOR, FONT, GEO, ROLE_PAINT, TYPE, inkOn, paintFromColor, wireColor, type CardPaint } from './tokens';

const text = (s: string, x: number, y: number, size: number, fill: string, weight = 400, align: 'center' | 'left' = 'left') =>
  renderRichLineSvg(s, x, y, { fontSize: size, fontFamily: FONT, fontWeight: weight, fill, align });
const rect = (b: Box, rx: number, fill: string, extra = '') =>
  `<rect x="${fmt(b.x)}" y="${fmt(b.y)}" width="${fmt(b.width)}" height="${fmt(b.height)}" rx="${rx}" ry="${rx}" fill="${fill}"${extra}/>`;
const hairline = (x1: number, y1: number, x2: number, y2: number, color: string = COLOR.hairline) =>
  `<line x1="${fmt(x1)}" y1="${fmt(y1)}" x2="${fmt(x2)}" y2="${fmt(y2)}" stroke="${color}" stroke-width="0.8"/>`;
const dim = (svg: string, on: boolean | undefined) => (on && svg ? `<g opacity="${GEO.dim}">${svg}</g>` : svg);

/** Horizontal band whose top and/or bottom corners follow the card radius, so no clipPath is needed. */
function band(x: number, y: number, w: number, h: number, top: boolean, bottom: boolean, fill: string): string {
  const r = Math.min(GEO.cardRadius - 0.5, h / 2), a = top ? r : 0, b = bottom ? r : 0;
  const arc = (rad: number, ex: number, ey: number) => (rad ? `A${fmt(rad)} ${fmt(rad)} 0 0 1 ${fmt(ex)} ${fmt(ey)}` : '');
  return `<path d="M${fmt(x + a)} ${fmt(y)}H${fmt(x + w - a)}${arc(a, x + w, y + a)}V${fmt(y + h - b)}${arc(b, x + w - b, y + h)}H${fmt(x + b)}${arc(b, x, y + h - b)}V${fmt(y + a)}${arc(a, x + a, y)}Z" fill="${fill}"/>`;
}

// ───────────────────────────── nodes ─────────────────────────────

function paintOf(n: PositionedNode): CardPaint {
  const base = paintFromColor(n.spec.color) ?? ROLE_PAINT[n.spec.role ?? 'neutral'];
  const ink = sanitizeSvgColor(n.spec.textColor);
  return {
    ...base,
    border: sanitizeSvgColor(n.spec.stroke) ?? base.border,
    label: ink ?? base.label,
    sub: ink ?? base.sub,
    dashed: n.spec.dashed ?? base.dashed,
  };
}

function nodeSvg(n: PositionedNode, data: CleanFlowData): string {
  const { spec, x, y, width: w, height: h } = n;
  const p = paintOf(n);
  const lines = data.text[spec.id] ?? [];
  const stroke = ` stroke="${p.border}" stroke-width="1.1"${p.dashed ? ' stroke-dasharray="4 3"' : ''}`;
  const block = (cx: number, top: number, align: 'left' | 'center') => {
    let cy = top;
    return lines.map((l) => {
      const out = text(l.text, cx, cy + l.height / 2, l.size, l.tone === 'label' ? p.label : p.sub, l.weight, align);
      cy += l.height;
      return out;
    }).join('');
  };
  const textH = lines.reduce((s, l) => s + l.height, 0);

  if (spec.kind === 'ellipsis') {
    return [-9, 0, 9].map((d) => `<circle cx="${fmt(x + w / 2 + d)}" cy="${fmt(y + h / 2)}" r="2" fill="${COLOR.faint}"/>`).join('');
  }
  if (spec.shape === 'circle') {
    const cx = x + w / 2, cy = y + h / 2;
    const ring = `<circle cx="${fmt(cx)}" cy="${fmt(cy)}" r="${fmt(w / 2 - 0.55)}" fill="${p.fill}"${stroke}/>`;
    const sign = spec.label.trim();
    if (sign === '+' || sign === '×' || sign === '⊕' || sign === '⊗') {
      const s = 5.5, k = s * 0.75;
      const d = sign === '+' || sign === '⊕'
        ? `M${fmt(cx - s)} ${fmt(cy)}H${fmt(cx + s)}M${fmt(cx)} ${fmt(cy - s)}V${fmt(cy + s)}`
        : `M${fmt(cx - k)} ${fmt(cy - k)}L${fmt(cx + k)} ${fmt(cy + k)}M${fmt(cx + k)} ${fmt(cy - k)}L${fmt(cx - k)} ${fmt(cy + k)}`;
      return `${ring}<path d="${d}" fill="none" stroke="${p.label}" stroke-width="1.5" stroke-linecap="round"/>`;
    }
    return ring + block(cx, cy - textH / 2, 'center');
  }
  if (spec.shape === 'cylinder') {
    const ry = GEO.drumRy, rx = w / 2;
    const fill = p.fill === '#FFFFFF' ? COLOR.stage : p.fill;
    const body = `M${fmt(x)} ${fmt(y + ry)}A${fmt(rx)} ${ry} 0 0 1 ${fmt(x + w)} ${fmt(y + ry)}V${fmt(y + h - ry)}A${fmt(rx)} ${ry} 0 0 1 ${fmt(x)} ${fmt(y + h - ry)}Z`;
    return `<path d="${body}" fill="${fill}"${stroke}/>`
      + `<ellipse cx="${fmt(x + rx)}" cy="${fmt(y + ry)}" rx="${fmt(rx)}" ry="${ry}" fill="#FFFFFF"${stroke}/>`
      + block(x + GEO.cardPadX, y + ry + (h - ry - textH) / 2 + 1, 'left');
  }

  const depth = p.dashed ? '' : rect({ x, y: y + 1.2, width: w, height: h }, GEO.cardRadius, spec.color || (spec.role ?? 'neutral') !== 'neutral' && spec.role !== 'input' ? p.border : COLOR.depth);
  const card = depth + rect(n, GEO.cardRadius, p.fill, stroke);
  const frame = `<rect x="${fmt(x)}" y="${fmt(y)}" width="${fmt(w)}" height="${fmt(h)}" rx="${GEO.cardRadius}" ry="${GEO.cardRadius}" fill="none"${stroke}/>`;
  const headH = lines.length ? textH + 14 : 0;
  const head = lines.length ? block(x + GEO.cardPadX, y + 7, 'left') : '';

  if (spec.kind === 'strata' && spec.strata) {
    const natural = headH + spec.strata.reduce((s, r) => s + strataHeight(r), 0);
    const grow = (h - natural) / spec.strata.length;
    const shades = { white: '#FFFFFF', light: '#F8FAFC', mid: '#F1F5F9', dark: '#E2E8F0' } as const;
    const out = [card];
    let cy = y + headH;
    spec.strata.forEach((s, i) => {
      const rh = strataHeight(s) + grow, last = i === spec.strata!.length - 1;
      const inkX = x + GEO.cardPadX, m = cy + rh / 2;
      out.push(band(x, cy, w, rh, i === 0 && !headH, last, shades[s.shade ?? 'light']));
      if (i > 0 || headH) out.push(hairline(x, cy, x + w, cy));
      out.push(text(s.label, inkX, s.sublabel ? m - 6.5 : m, 11, COLOR.title, 500));
      if (s.sublabel) out.push(text(s.sublabel, inkX, m + 7.5, TYPE.sub, COLOR.muted));
      cy += rh;
    });
    return out.join('') + frame + head;
  }
  if (spec.kind === 'table' && spec.table) {
    const { headers, rows, cellFills } = spec.table;
    const natural = data.columns[spec.id];
    const scale = w / natural.reduce((a, b) => a + b, 0);
    const colX = natural.map((_, i) => x + natural.slice(0, i).reduce((a, b) => a + b, 0) * scale);
    const top = y + headH;
    const body = top + (headers ? TABLE.head : 0);
    const rowH = (y + h - body) / rows.length;
    const out = [card];
    if (headers) {
      out.push(band(x, top, w, TABLE.head, !headH, false, COLOR.stage));
      headers.forEach((c, i) => out.push(text(c, colX[i] + 10, top + TABLE.head / 2, 9.5, COLOR.muted, 600)));
    }
    if (headH) out.push(hairline(x, top, x + w, top));
    rows.forEach((row, r) => {
      const ry = body + r * rowH;
      row.forEach((cell, c) => {
        const fill = sanitizeSvgColor(cellFills?.[r]?.[c]);
        if (fill) {
          const box = { x: colX[c] + 4, y: ry + 3, width: natural[c] * scale - 8, height: rowH - 6 };
          out.push(rect(box, 4, fill));
        }
        if (cell) out.push(text(cell, colX[c] + 10, ry + rowH / 2, TYPE.sub, fill ? inkOn(fill) : c === 0 ? COLOR.title : COLOR.muted, c === 0 ? 500 : 400));
      });
      if (r > 0 || headers) out.push(hairline(x, ry, x + w, ry));
    });
    return out.join('') + frame + head;
  }
  return card + block(x + GEO.cardPadX, y + (h - textH) / 2, 'left');
}

// ───────────────────────────── groups ─────────────────────────────

const groupFill = (g: PositionedGroup) => (g.depth === 0 ? COLOR.stage : g.depth % 2 ? COLOR.nested : COLOR.stage);
const groupSvg = (g: PositionedGroup) =>
  rect(g, g.depth === 0 ? GEO.stageRadius : GEO.cardRadius, groupFill(g), ` stroke="${COLOR.stageBorder}" stroke-width="1"`);

const chromeText = (t: HeaderText) => text(t.text, t.x, t.y, t.size, t.fill, t.weight);

function headerSvg(h: StageHeader): string {
  const b = h.badgeBox;
  const pill = b && h.badge
    ? rect(b, 4.5, COLOR.stageBadge) + text(h.badge, b.x + b.width / 2, b.y + b.height / 2, 9, '#FFFFFF', 600, 'center')
    : '';
  return pill + h.lines.map(chromeText).join('');
}

// ───────────────────────────── wires ─────────────────────────────

interface Hop extends Pt { arc: boolean; color: string; under: string; dimmed: boolean }
const HOP_R = 5;
const DASH = { solid: '', dashed: '5 4', dotted: '1.2 4' } as const;
const styleOf = (e: PositionedEdge) => (e.spec.dashed ? 'dashed' : e.spec.style ?? 'solid');
const strokeAttr = (color: string, style: keyof typeof DASH = 'solid') =>
  `fill="none" stroke="${color}" stroke-width="${GEO.wire}"${DASH[style] ? ` stroke-dasharray="${DASH[style]}"${style === 'dotted' ? ' stroke-linecap="round"' : ''}` : ''}`;

/** Horizontal wires bridge vertical ones; the rule is orientation-based so shared trunks agree. */
function findHops(edges: PositionedEdge[]): Pt[][] {
  return edges.map((e) => {
    const hops: Pt[] = [];
    for (let i = 1; i < e.points.length; i++) {
      const a = e.points[i - 1], b = e.points[i];
      if (Math.abs(a.y - b.y) > 0.01) continue;
      const lo = Math.min(a.x, b.x), hi = Math.max(a.x, b.x);
      for (const o of edges) {
        if (o === e) continue;
        for (let k = 1; k < o.points.length; k++) {
          const p = o.points[k - 1], q = o.points[k];
          if (Math.abs(p.x - q.x) > 0.01) continue;
          const top = Math.min(p.y, q.y), bottom = Math.max(p.y, q.y);
          if (p.x > lo + 2 && p.x < hi - 2 && a.y > top + 2 && a.y < bottom - 2
            && !hops.some((h) => Math.abs(h.x - p.x) < 2 && Math.abs(h.y - a.y) < 2)) hops.push({ x: p.x, y: a.y });
        }
      }
    }
    return hops;
  });
}

function tip(at: Pt, from: Pt, color: string): string {
  const len = Math.hypot(at.x - from.x, at.y - from.y) || 1;
  const ux = (at.x - from.x) / len, uy = (at.y - from.y) / len;
  const bx = at.x - ux * 7, by = at.y - uy * 7;
  return `<path d="M${fmt(at.x)} ${fmt(at.y)}L${fmt(bx - uy * 3.5)} ${fmt(by + ux * 3.5)}L${fmt(bx + uy * 3.5)} ${fmt(by - ux * 3.5)}Z" fill="${color}" stroke="${color}" stroke-width="0.6" stroke-linejoin="round"/>`;
}

function edgeSvg(e: PositionedEdge, hops: Pt[], color: string): { svg: string; arcs: Array<Pt & { arc: boolean }> } {
  const raw = simplify(e.points);
  const pts = raw.map((p) => ({ ...p }));
  const n = pts.length;
  const pull = (p: Pt, toward: Pt, by: number) => {
    const len = Math.hypot(toward.x - p.x, toward.y - p.y) || 1;
    return { x: p.x + ((toward.x - p.x) / len) * by, y: p.y + ((toward.y - p.y) / len) * by };
  };
  const arrow = e.spec.arrow ?? 'end';
  if (arrow !== 'none') pts[n - 1] = pull(raw[n - 1], raw[n - 2], 5.5);
  if (arrow === 'both') pts[0] = pull(raw[0], raw[1], 5.5);

  const seg = (i: number) => Math.hypot(raw[i].x - raw[i - 1].x, raw[i].y - raw[i - 1].y);
  const radius = (i: number) => {
    const before = i === 1 ? seg(1) - (arrow === 'both' ? 5.5 : 0) : seg(i) / 2;
    const after = i === n - 2 ? seg(i + 1) - (arrow === 'none' ? 0 : 5.5) : seg(i + 1) / 2;
    return Math.max(0, Math.min(GEO.bend, before, after));
  };
  const arcs: Array<Pt & { arc: boolean }> = [];
  let d = `M${fmt(pts[0].x)} ${fmt(pts[0].y)}`;
  for (let i = 1; i < n; i++) {
    const a = pts[i - 1], b = pts[i];
    if (Math.abs(a.y - b.y) < 0.01) {
      const dir = b.x > a.x ? 1 : -1;
      const lo = Math.min(a.x, b.x), hi = Math.max(a.x, b.x);
      const rs = i > 1 ? radius(i - 1) : 0, re = i < n - 1 ? radius(i) : 2;
      let cursor = a.x + dir * rs;
      for (const h of hops.filter((p) => Math.abs(p.y - a.y) < 0.01 && p.x > lo && p.x < hi).sort((p, q) => (p.x - q.x) * dir)) {
        const fits = (h.x - cursor) * dir >= HOP_R + 0.5 && (b.x - h.x) * dir >= re + HOP_R + 0.5;
        arcs.push({ ...h, arc: fits });
        if (!fits) continue;
        d += `L${fmt(h.x - dir * HOP_R)} ${fmt(h.y)}A${HOP_R} ${HOP_R} 0 0 ${dir > 0 ? 1 : 0} ${fmt(h.x + dir * HOP_R)} ${fmt(h.y)}`;
        cursor = h.x + dir * HOP_R;
      }
    }
    if (i === n - 1) { d += `L${fmt(b.x)} ${fmt(b.y)}`; break; }
    const r = radius(i), before = pull(raw[i], raw[i - 1], r), after = pull(raw[i], raw[i + 1], r);
    d += `L${fmt(before.x)} ${fmt(before.y)}`;
    if (r > 0.3) d += `Q${fmt(b.x)} ${fmt(b.y)} ${fmt(after.x)} ${fmt(after.y)}`;
  }
  const heads = (arrow !== 'none' ? tip(raw[n - 1], raw[n - 2], color) : '') + (arrow === 'both' ? tip(raw[0], raw[1], color) : '');
  return { svg: `<path d="${d}" ${strokeAttr(color, styleOf(e))}/>${heads}`, arcs };
}

function hopSvg(h: Hop): string {
  const d = h.arc
    ? `M${fmt(h.x - HOP_R)} ${fmt(h.y)}A${HOP_R} ${HOP_R} 0 0 1 ${fmt(h.x + HOP_R)} ${fmt(h.y)}`
    : `M${fmt(h.x - 4)} ${fmt(h.y)}H${fmt(h.x + 4)}`;
  // The redraw runs a little past the halo so the bridge meets its wire without a notch.
  const wire = h.arc
    ? `M${fmt(h.x - HOP_R - 3)} ${fmt(h.y)}H${fmt(h.x - HOP_R)}A${HOP_R} ${HOP_R} 0 0 1 ${fmt(h.x + HOP_R)} ${fmt(h.y)}H${fmt(h.x + HOP_R + 3)}`
    : d;
  return `<path d="${d}" fill="none" stroke="${h.under}" stroke-width="5"/>${dim(`<path d="${wire}" ${strokeAttr(h.color)}/>`, h.dimmed)}`;
}

function labelSvg(e: PositionedEdge, color: string): string {
  const b = e.labelBox;
  if (!b) return '';
  const cy = b.y + b.height / 2;
  const out: string[] = [];
  let x = b.x;
  if (e.spec.step !== undefined) {
    const s = String(e.spec.step);
    const w = Math.max(STEP_D, Math.ceil(measureRichLine(s, TYPE.step, true).width + 9));
    out.push(rect({ x, y: cy - STEP_D / 2, width: w, height: STEP_D }, STEP_D / 2, COLOR.step));
    out.push(text(s, x + w / 2, cy, TYPE.step, '#FFFFFF', 700, 'center'));
    x += w + 3;
  }
  if (e.spec.label) {
    const w = b.x + b.width - x;
    out.push(rect({ x, y: cy - PILL_H / 2, width: w, height: PILL_H }, 8, '#FFFFFF', ` stroke="${COLOR.pillBorder}" stroke-width="0.85"`));
    out.push(text(e.spec.label, x + w / 2, cy, TYPE.edge, color === COLOR.wire ? COLOR.pillText : color, 500, 'center'));
  }
  return out.join('');
}

function legendSvg(l: LegendItem): string {
  const a = { x: l.x, y: l.y }, b = { x: l.x + 26, y: l.y };
  return `<path d="M${fmt(a.x + (l.arrow === 'both' ? 5 : 0))} ${fmt(a.y)}H${fmt(b.x - (l.arrow === 'none' ? 0 : 5))}" ${strokeAttr(l.color, l.style)}/>`
    + (l.arrow !== 'none' ? tip(b, a, l.color) : '') + (l.arrow === 'both' ? tip(a, b, l.color) : '')
    + text(l.label, l.x + 34, l.y, TYPE.sub, COLOR.muted);
}

// ───────────────────────────── document ─────────────────────────────

/** Arrowheads are inline paths, so the system needs no defs and no ids. */
export function renderCleanBody(layout: DiagramLayout, _opts: SystemRenderOptions = {}): { defs: string; body: string } {
  if (layout.plot) return { defs: '', body: renderCleanPlot(layout) };
  const data = layout.systemData!.clean as CleanFlowData;
  const dimGroup = (id?: string): boolean => {
    for (let g = id ? layout.groupMap.get(id) : undefined; g; g = g.spec.parent ? layout.groupMap.get(g.spec.parent) : undefined) {
      if (g.spec.dimmed) return true;
    }
    return false;
  };
  const dimEnd = (id: string) => {
    const n = layout.nodeMap.get(id);
    return n ? Boolean(n.spec.dimmed) || dimGroup(n.spec.group) : dimGroup(id);
  };
  const dimEdge = (e: PositionedEdge) => dimEnd(e.spec.from) || dimEnd(e.spec.to);
  const under = (p: Pt) => {
    const host = layout.groups.filter((g) => p.x > g.x && p.x < g.x + g.width && p.y > g.y && p.y < g.y + g.height).pop();
    return host ? groupFill(host) : COLOR.canvas;
  };

  const hops = findHops(layout.edges);
  const bridges = new Map<string, Hop>();
  const wires = layout.edges.map((e, i) => {
    const color = wireColor(e.spec.role);
    const { svg, arcs } = edgeSvg(e, hops[i], color);
    for (const a of arcs) bridges.set(`${fmt(a.x)},${fmt(a.y)}`, { ...a, color, under: under(a), dimmed: dimEdge(e) });
    return dim(svg, dimEdge(e));
  });
  const body = [
    ...layout.groups.map((g) => dim(groupSvg(g), dimGroup(g.spec.id))),
    ...wires,
    ...[...bridges.values()].map(hopSvg),
    ...data.headers.map((h) => dim(headerSvg(h), dimGroup(h.groupId))),
    ...layout.nodes.map((n) => dim(nodeSvg(n, data), n.spec.dimmed || dimGroup(n.spec.group))),
    ...layout.edges.map((e) => dim(labelSvg(e, wireColor(e.spec.role)), dimEdge(e))),
    ...data.chrome.map(chromeText),
    ...data.legend.map(legendSvg),
  ].filter(Boolean).join('\n');
  return { defs: '', body };
}

export function renderCleanSvg(layout: DiagramLayout, opts: SystemRenderOptions = {}): string {
  const { body } = renderCleanBody(layout, opts);
  const w = fmt(layout.width), h = fmt(layout.height);
  const name = layout.spec.title
    ? parseRichSegments(layout.spec.title).map((s) => s.content).join('')
    : 'Clean Flow figure';
  const background = opts.transparent ? '' : `<rect x="0" y="0" width="${w}" height="${h}" fill="${COLOR.canvas}"/>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" version="1.1" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" role="img" aria-label="${escapeXml(name)}">${background}\n${body}\n</svg>`;
}
