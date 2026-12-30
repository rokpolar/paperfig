import type { DiagramLayout, PositionedEdge, PositionedGroup, PositionedNode } from '../../core/schema';
import { escapeXml, fmt, measureRichLine, renderRichLineSvg } from '../../core/math';
import type { SystemRenderOptions } from '../types';
import { glyphOf, glyphSize, type NatureData, type Pt, type RecyclePill } from './layout';
import { renderNaturePlot, type NaturePlotData } from './plot';
import { BEND_R, FONT, GLYPH, HAIR_W, HAIRLINE, HIGHWAY_BEND_R, INK, MATRIX_CELLS, PILL_INK, ROLE_FILL, SIZE, STRIP_CELLS, TEXT, WIRE_W } from './tokens';

const text = (s: string, x: number, y: number, size: number, fill = TEXT, weight = 400, align: 'center' | 'left' = 'center') =>
  renderRichLineSvg(s, x, y, { fontSize: size, fontFamily: FONT, fontWeight: weight, fill, align });

const rect = (x: number, y: number, w: number, h: number, fill: string, extra = '') =>
  `<rect x="${fmt(x)}" y="${fmt(y)}" width="${fmt(w)}" height="${fmt(h)}" fill="${fill}"${extra}/>`;

function glyph(kind: 'matrix' | 'strip' | 'drum', x: number, y: number, w: number, h: number): string {
  if (kind === 'matrix') {
    const c = w / 4;
    return MATRIX_CELLS.flatMap((row, r) =>
      row.map((v, i) => rect(x + i * c, y + r * c, c, c, GLYPH.matrix[v], ' stroke="#FFFFFF" stroke-width="0.4"'))
    ).join('');
  }
  if (kind === 'strip') {
    const c = w / STRIP_CELLS.length;
    return STRIP_CELLS.map((v, i) =>
      rect(x + i * c, y, c, h, v < 0 ? '#FFFFFF' : GLYPH.strip[v], ` stroke="${v < 0 ? '#9CA3AF' : '#FFFFFF'}" stroke-width="0.4"`)
    ).join('');
  }
  return drum(x, y, w, h, '#F3F4F6', '#6B7280');
}

function drum(x: number, y: number, w: number, h: number, fill: string, stroke: string): string {
  const ry = Math.min(8, h * 0.14);
  const rx = w / 2;
  const body = `M${fmt(x)} ${fmt(y + ry)}A${fmt(rx)} ${fmt(ry)} 0 0 1 ${fmt(x + w)} ${fmt(y + ry)}V${fmt(y + h - ry)}A${fmt(rx)} ${fmt(ry)} 0 0 1 ${fmt(x)} ${fmt(y + h - ry)}Z`;
  const lid = `M${fmt(x)} ${fmt(y + ry)}A${fmt(rx)} ${fmt(ry)} 0 0 0 ${fmt(x + w)} ${fmt(y + ry)}`;
  return `<path d="${body}" fill="${fill}" stroke="${stroke}" stroke-width="${HAIR_W}"/><path d="${lid}" fill="none" stroke="${stroke}" stroke-width="${HAIR_W}"/>`;
}

function renderNode(n: PositionedNode, data: NatureData): string {
  const { spec, x, y, width, height } = n;
  const lines = data.nodeText[spec.id] ?? [];
  const fill = spec.color ?? ROLE_FILL[spec.role ?? 'neutral'];
  const stroke = spec.stroke ?? HAIRLINE;
  const ink = spec.textColor ?? TEXT;
  const cx = x + width / 2;
  const dash = spec.dashed ? ' stroke-dasharray="4 3"' : '';
  const out: string[] = [];

  if (spec.shape === 'circle') {
    const r = width / 2, cy = y + height / 2;
    const isOp = width <= 22;
    out.push(`<circle cx="${fmt(cx)}" cy="${fmt(cy)}" r="${fmt(r - 0.45)}" fill="#FFFFFF" stroke="${spec.stroke ?? '#123693'}" stroke-width="0.9"${dash}/>`);
    const sym = spec.label.trim();
    if (isOp && (sym === '+' || sym === '' || sym === '⊕')) {
      out.push(`<path d="M${fmt(cx - 4.5)} ${fmt(cy)}H${fmt(cx + 4.5)}M${fmt(cx)} ${fmt(cy - 4.5)}V${fmt(cy + 4.5)}" fill="none" stroke="${INK}" stroke-width="0.9"/>`);
    } else out.push(text(sym, cx, cy, isOp ? 11 : SIZE.label, ink));
    return out.join('');
  }

  const cylinder = spec.shape === 'cylinder';
  out.push(cylinder
    ? drum(x, y, width, height, spec.color ?? '#F3F4F6', spec.stroke ?? '#6B7280')
    : rect(x, y, width, height, fill, ` stroke="${stroke}" stroke-width="${HAIR_W}" rx="0"${dash}`));

  const g = glyphOf(spec);
  const gs = g ? glyphSize(g) : undefined;
  const textH = lines.reduce((s, l) => s + l.height, 0);
  const total = textH + (gs ? gs.h + 7 : 0);
  let cursor = y + (height - total) / 2 + (cylinder ? Math.min(8, height * 0.14) / 2 : 0);
  if (g && gs) {
    out.push(glyph(g, cx - gs.w / 2, cursor, gs.w, gs.h));
    cursor += gs.h + 7;
  }
  for (const line of lines) {
    out.push(text(line.text, cx, cursor + line.height / 2, line.size, ink));
    cursor += line.height;
  }
  return out.join('');
}

function renderGroup(g: PositionedGroup, at?: { x: number; masked: boolean }): string {
  const dash = g.spec.style === 'dashed' ? ' stroke-dasharray="4 3"' : '';
  const box = rect(g.x, g.y, g.width, g.height, g.spec.style === 'subtle' ? '#FAFBFB' : 'none',
    ` stroke="#78716C" stroke-width="${HAIR_W}" rx="0"${dash}`);
  const label = [g.spec.label, g.spec.repeat].filter(Boolean).join(' ');
  if (at) return box; // Caption is painted above the wires, see renderGroupLabel.
  return box + (label ? text(label, g.x + 8, g.y + 10, SIZE.sub, TEXT, 400, 'left') : '');
}

function renderGroupLabel(g: PositionedGroup, at: { x: number; masked: boolean }): string {
  const label = [g.spec.label, g.spec.repeat].filter(Boolean).join(' ');
  if (!label) return '';
  const mask = at.masked
    ? rect(at.x - 3, g.y + 3, measureRichLine(label, SIZE.sub).width + 6, 14, g.spec.style === 'subtle' ? '#FAFBFB' : '#FFFFFF')
    : '';
  return mask + text(label, at.x, g.y + 10, SIZE.sub, TEXT, 400, 'left');
}

/** Recycling return pill: subtle slate capsule with a drawn arrow pointing along the return flow. */
function renderPill(b: { x: number; y: number; width: number; height: number }, pill: RecyclePill): string {
  const cy = b.y + b.height / 2, ax = b.x + 14;
  const { ux, uy } = pill;
  const tip = { x: ax + ux * 5, y: cy + uy * 5 };
  const wing = (s: number) => `${fmt(tip.x - ux * 3.2 - uy * 2.4 * s)} ${fmt(tip.y - uy * 3.2 + ux * 2.4 * s)}`;
  return rect(b.x, b.y, b.width, b.height, '#E8F1F5', ' stroke="#76A5AF" stroke-width="0.7" rx="8"')
    + `<path d="M${fmt(ax - ux * 5)} ${fmt(cy - uy * 5)}L${fmt(tip.x)} ${fmt(tip.y)}M${wing(1)}L${fmt(tip.x)} ${fmt(tip.y)}L${wing(-1)}" fill="none" stroke="${PILL_INK}" stroke-width="0.9"/>`
    + text(pill.text, b.x + 23, cy, SIZE.edge, PILL_INK, 400, 'left');
}

function roundedPath(pts: Pt[], bend = BEND_R): string {
  let d = `M${fmt(pts[0].x)} ${fmt(pts[0].y)}`;
  for (let i = 1; i < pts.length - 1; i++) {
    const a = pts[i - 1], b = pts[i], c = pts[i + 1];
    const la = Math.hypot(b.x - a.x, b.y - a.y), lc = Math.hypot(c.x - b.x, c.y - b.y);
    const r = Math.min(bend, la / 2, lc / 2);
    if (r < 0.5) { d += `L${fmt(b.x)} ${fmt(b.y)}`; continue; }
    d += `L${fmt(b.x - ((b.x - a.x) / la) * r)} ${fmt(b.y - ((b.y - a.y) / la) * r)}`;
    d += `Q${fmt(b.x)} ${fmt(b.y)} ${fmt(b.x + ((c.x - b.x) / lc) * r)} ${fmt(b.y + ((c.y - b.y) / lc) * r)}`;
  }
  const end = pts[pts.length - 1];
  return `${d}L${fmt(end.x)} ${fmt(end.y)}`;
}

function inlineHead(tip: Pt, from: Pt, color: string): string {
  const len = Math.hypot(tip.x - from.x, tip.y - from.y) || 1;
  const ux = (tip.x - from.x) / len, uy = (tip.y - from.y) / len;
  const bx = tip.x - ux * 6.5, by = tip.y - uy * 6.5;
  return `<path d="M${fmt(tip.x)} ${fmt(tip.y)}L${fmt(bx - uy * 2.8)} ${fmt(by + ux * 2.8)}L${fmt(bx + uy * 2.8)} ${fmt(by - ux * 2.8)}Z" fill="${color}" stroke="none"/>`;
}

function renderEdge(e: PositionedEdge, color: string, marker: ((c: string) => string) | undefined, bend = BEND_R): string {
  const { spec, points } = e;
  if (points.length < 2) return '';
  const arrow = spec.arrow ?? 'end';
  const dash = spec.recycle || spec.dashed || spec.style === 'dashed' ? ' stroke-dasharray="4 3"'
    : spec.style === 'dotted' ? ' stroke-dasharray="1.2 2.6"' : '';
  const last = points.length - 1;
  const ref = marker ? marker(color) : '';
  const attrs = (marker && arrow !== 'none' ? ` marker-end="url(#${ref})"` : '') + (marker && arrow === 'both' ? ` marker-start="url(#${ref})"` : '');
  let out = `<path d="${roundedPath(points, bend)}" fill="none" stroke="${color}" stroke-width="${WIRE_W}"${dash}${attrs}/>`;
  if (!marker && arrow !== 'none') out += inlineHead(points[last], points[last - 1], color);
  if (!marker && arrow === 'both') out += inlineHead(points[0], points[1], color);
  return out;
}

function renderPanels(layout: DiagramLayout, opts: SystemRenderOptions, prefix: string) {
  let defs = '';
  const body: string[] = [];
  const spec = layout.spec;
  if (spec.title) body.push(text(spec.title, spec.padding ?? 32, (spec.padding ?? 32) + 8, SIZE.title, INK, 700, 'left'));
  layout.panels!.panels.forEach((p, i) => {
    const sub = renderNatureBody(p.layout, { ...opts, idPrefix: `${prefix}-p${i}` });
    defs += sub.defs;
    let cursor = p.x;
    if (p.badge) {
      body.push(text(p.badge, cursor, p.y + 9, SIZE.panel, INK, 700, 'left'));
      cursor += measureRichLine(p.badge, SIZE.panel, true).width + 10;
    }
    if (p.spec.title) body.push(text(p.spec.title, cursor, p.y + 9, SIZE.label, INK, 400, 'left'));
    body.push(`<g transform="translate(${fmt(p.contentX)} ${fmt(p.contentY)})">${sub.body}</g>`);
  });
  if (spec.caption && layout.panels!.captionY !== undefined) {
    body.push(text(spec.caption, spec.padding ?? 32, layout.panels!.captionY, SIZE.sub, TEXT, 400, 'left'));
  }
  return { defs, body: body.join('') };
}

export function renderNatureBody(layout: DiagramLayout, opts: SystemRenderOptions = {}): { defs: string; body: string } {
  const prefix = (opts.idPrefix ?? 'nat').replace(/[^A-Za-z0-9_-]/g, '-');
  if (layout.panels) return renderPanels(layout, opts, prefix);
  const plot = layout.systemData?.plot as NaturePlotData | undefined;
  if (plot) return { defs: '', body: renderNaturePlot(plot) };

  const data = layout.systemData as unknown as NatureData;
  const markers = new Map<string, string>();
  const defs: string[] = [];
  const marker = opts.inlineArrowheads
    ? undefined
    : (color: string) => {
        let id = markers.get(color);
        if (!id) {
          id = `${prefix}-arrow-${markers.size}`;
          markers.set(color, id);
          defs.push(`<marker id="${id}" viewBox="0 0 6.5 5.6" refX="6.5" refY="2.8" markerWidth="6.5" markerHeight="5.6" markerUnits="userSpaceOnUse" orient="auto-start-reverse"><path d="M0 0L6.5 2.8L0 5.6Z" fill="${color}"/></marker>`);
        }
        return id;
      };
  const tag = (attr: string, id: string, svg: string) =>
    opts.cleanForExport === false ? `<g ${attr}="${escapeXml(id)}">${svg}</g>` : svg;

  const body: string[] = [];
  const spec = layout.spec;
  const pad = spec.padding ?? 32;
  if (spec.title) body.push(text(spec.title, pad, pad + 7, SIZE.title, INK, 700, 'left'));
  body.push(...layout.groups.map((g) => tag('data-pf-group', g.spec.id, renderGroup(g, data.groupLabels[g.spec.id]))));
  const riding = new Set(data.highways.flatMap((h) => h.edges));
  const edge = (e: PositionedEdge, bend?: number) =>
    tag('data-pf-edge', e.id, renderEdge(e, data.edgeColors[e.index], marker, bend));
  body.push(...layout.edges.filter((e) => !riding.has(e.index)).map((e) => edge(e)));
  // Lowest lane first: risers of upper lanes then hop over it through a small white gap.
  const straight = (pts: Pt[], attrs: string) =>
    `<path d="M${fmt(pts[0].x)} ${fmt(pts[0].y)}L${fmt(pts[1].x)} ${fmt(pts[1].y)}" fill="none" ${attrs}/>`;
  for (const h of [...data.highways].reverse()) {
    body.push(straight(h.guide, `stroke="${h.color}" stroke-width="${WIRE_W}" stroke-opacity="0.35"`));
    body.push(...h.gaps.map((g) => straight(g, 'stroke="#FFFFFF" stroke-width="4.6"')));
    body.push(...layout.edges.filter((e) => h.edges.includes(e.index)).map((e) => edge(e, HIGHWAY_BEND_R)));
  }
  for (const g of layout.groups) {
    const at = data.groupLabels[g.spec.id];
    if (at) body.push(renderGroupLabel(g, at));
  }
  body.push(...layout.nodes.map((n) => tag('data-pf-node', n.spec.id, renderNode(n, data))));
  for (const e of layout.edges) {
    const b = e.labelBox;
    const pill = data.pills[e.index];
    if (b && pill) body.push(renderPill(b, pill));
    else if (b && e.spec.label) body.push(text(e.spec.label, b.x + b.width / 2, b.y + b.height / 2, SIZE.edge, data.edgeColors[e.index]));
  }
  for (const m of data.trackMarks) {
    const cy = m.y + m.height / 2;
    let x = m.x;
    if (m.glyph === 'strip') { body.push(glyph('strip', x, cy - 3.5, 24, 7)); x += 27; }
    else if (m.glyph !== 'none') { body.push(glyph(m.glyph, x, cy - 5, 10, 10)); x += 13; }
    body.push(text(m.label, x, cy, SIZE.edge, m.color, 400, 'left'));
  }
  let lx = pad;
  for (const item of spec.wireLegend ?? []) {
    const y = layout.height - pad - 6;
    const dash = item.style === 'dashed' ? ' stroke-dasharray="4 3"' : item.style === 'dotted' ? ' stroke-dasharray="1.2 2.6"' : '';
    const color = item.color ?? '#123693';
    body.push(`<path d="M${fmt(lx)} ${fmt(y)}h22" fill="none" stroke="${color}" stroke-width="${WIRE_W}"${dash}/>`);
    body.push(text(item.label, lx + 28, y, SIZE.edge, TEXT, 400, 'left'));
    lx += 42 + measureRichLine(item.label, SIZE.edge).width;
  }
  return { defs: defs.join(''), body: body.join('') };
}

export function renderNatureSvg(layout: DiagramLayout, opts: SystemRenderOptions = {}): string {
  const { defs, body } = renderNatureBody(layout, opts);
  const w = fmt(layout.width), h = fmt(layout.height);
  return `<svg xmlns="http://www.w3.org/2000/svg" version="1.1" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${
    defs ? `<defs>${defs}</defs>` : ''
  }${opts.transparent ? '' : rect(0, 0, layout.width, layout.height, '#FFFFFF')}${body}</svg>`;
}
