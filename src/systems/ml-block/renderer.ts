import { escapeXml, fmt, measureRichLine, renderRichLineSvg } from '../../core/math';
import type { DiagramLayout, PositionedEdge, PositionedGroup, PositionedNode } from '../../core/schema';
import type { SystemRenderOptions } from '../types';
import { tokenCount, type MlSystemData, type TextItem } from './layout';
import { FONT, GEO, INK, NESTED_FILL, ROLE_FILL, TEXT, TYPE, ZONE_FILL, safeColor } from './tokens';

function idBase(opts: SystemRenderOptions): string {
  const raw = (opts.idPrefix ?? '').replace(/[^A-Za-z0-9_-]/g, '');
  if (!raw) return 'ml';
  return raw === 'ml' || raw.startsWith('ml-') ? raw.replace(/-+$/, '') : `ml-${raw.replace(/-+$/, '')}`;
}

const line = (text: string, x: number, y: number, size: number, extra: { weight?: number; fill?: string; align?: 'left' | 'center' } = {}) =>
  renderRichLineSvg(text, x, y, {
    fontSize: size, fontFamily: FONT, fontWeight: extra.weight ?? 400, fill: extra.fill ?? TEXT, align: extra.align,
  });

const textItem = (t: TextItem, extra: Parameters<typeof line>[4] = {}) =>
  line(t.text, extra.align === 'left' ? t.x : t.x + t.width / 2, t.y + t.height / 2, t.fontSize, extra);

function stack(lines: Array<{ text: string; size: number; min: number }>, x: number, centerY: number, fill: string): string {
  const heights = lines.map((l) => Math.max(l.min, measureRichLine(l.text, l.size).height));
  let y = centerY - heights.reduce((a, b) => a + b, 0) / 2;
  return lines.map((l, i) => {
    const out = line(l.text, x, y + heights[i] / 2, l.size, { fill });
    y += heights[i];
    return out;
  }).join('');
}

function textLines(n: PositionedNode) {
  return [
    ...(n.spec.label ? n.spec.label.split('\n').map((text) => ({ text, size: TYPE.label, min: GEO.lineHeight })) : []),
    ...[...(n.spec.sublabel?.split('\n') ?? []), ...(n.spec.details ?? [])].map((text) => ({ text, size: TYPE.sub, min: GEO.subLineHeight })),
  ];
}

function opSvg(n: PositionedNode): string {
  const x = n.x + n.width / 2;
  const y = n.y + n.height / 2;
  const label = n.spec.label.replace(/\$/g, '').replace(/^\\/, '').trim();
  const circle = `<circle cx="${fmt(x)}" cy="${fmt(y)}" r="${fmt(n.width / 2 - 0.75)}" fill="#FFFFFF" stroke="#111827" stroke-width="1.5"/>`;
  const stroke = (d: string) => `<path d="${d}" fill="none" stroke="#111827" stroke-width="2"/>`;
  const a = 6;
  const b = 4.6;
  if (['+', '⊕', 'oplus'].includes(label)) return circle + stroke(`M ${fmt(x - a)} ${fmt(y)} H ${fmt(x + a)} M ${fmt(x)} ${fmt(y - a)} V ${fmt(y + a)}`);
  if (['×', '⊗', 'otimes', 'times'].includes(label)) return circle + stroke(`M ${fmt(x - b)} ${fmt(y - b)} L ${fmt(x + b)} ${fmt(y + b)} M ${fmt(x - b)} ${fmt(y + b)} L ${fmt(x + b)} ${fmt(y - b)}`);
  return circle + line(n.spec.label, x, y, 14, { weight: 700 });
}

function nodeSvg(n: PositionedNode): string {
  const spec = n.spec;
  if (spec.kind === 'op') return opSvg(n);
  const fill = safeColor(spec.color) ?? ROLE_FILL[spec.role];
  const color = safeColor(spec.textColor) ?? TEXT;
  const frozen = spec.role === 'freeze' || spec.dashed;
  const outline = safeColor(spec.stroke) ?? (frozen ? '#9CA3AF' : undefined);
  const paint = `fill="${fill}" stroke="${outline ?? 'none'}"${outline ? ' stroke-width="1.1"' : ''}${frozen ? ' stroke-dasharray="4 3"' : ''}`;
  const mx = n.x + n.width / 2;

  if (spec.kind === 'ellipsis') {
    return [-8, 0, 8].map((d) => `<circle cx="${fmt(mx)}" cy="${fmt(n.y + n.height / 2 + d)}" r="2" fill="${INK}"/>`).join('');
  }
  if (spec.kind === 'token-grid') {
    const count = tokenCount(spec);
    const cols = Math.min(count, 16);
    const step = GEO.cell + GEO.cellGap;
    const x0 = mx - (cols * step - GEO.cellGap) / 2;
    const cells = Array.from({ length: count }, (_, i) => {
      const token = spec.tokens?.[i];
      const tokenFill = token && Object.hasOwn(ROLE_FILL, token) ? ROLE_FILL[token as keyof typeof ROLE_FILL] : safeColor(token) ?? fill;
      return `<rect x="${fmt(x0 + (i % cols) * step)}" y="${fmt(n.y + Math.floor(i / cols) * step)}" width="${GEO.cell}" height="${GEO.cell}" fill="${tokenFill}" stroke="none"/>`;
    }).join('');
    const top = n.y + Math.ceil(count / cols) * step - GEO.cellGap + 5;
    return cells + (textLines(n).length ? stack(textLines(n), mx, (top + n.y + n.height) / 2, color) : '');
  }
  let shape: string;
  if (spec.kind === 'trapezoid' || spec.kind === 'trapezoid-up') {
    const t = GEO.trapezoidInset;
    const [ti, bi] = spec.kind === 'trapezoid' ? [0, t] : [t, 0];
    shape = `<path d="M ${fmt(n.x + ti)} ${fmt(n.y)} H ${fmt(n.x + n.width - ti)} L ${fmt(n.x + n.width - bi)} ${fmt(n.y + n.height)} H ${fmt(n.x + bi)} Z" ${paint} stroke-linejoin="round"/>`;
  } else {
    shape = `<rect x="${fmt(n.x)}" y="${fmt(n.y)}" width="${fmt(n.width)}" height="${fmt(n.height)}" rx="${GEO.radius}" ${paint}/>`;
  }
  return shape + stack(textLines(n), mx, n.y + n.height / 2, color);
}

function groupSvg(g: PositionedGroup, isZone: boolean): string {
  const nested = g.depth > 0 && !isZone;
  const dashed = nested && g.spec.variant === 'enclosure';
  return `<rect x="${fmt(g.x)}" y="${fmt(g.y)}" width="${fmt(g.width)}" height="${fmt(g.height)}" rx="${nested ? 10 : GEO.zoneRadius}" fill="${nested ? NESTED_FILL : ZONE_FILL}" stroke="${dashed ? '#9CA3AF' : 'none'}"${dashed ? ' stroke-width="1" stroke-dasharray="5 4"' : ''}/>`;
}

function arrowHead(tip: { x: number; y: number }, from: { x: number; y: number }): string {
  const len = Math.hypot(tip.x - from.x, tip.y - from.y) || 1;
  const ux = (tip.x - from.x) / len;
  const uy = (tip.y - from.y) / len;
  const bx = tip.x - ux * 8;
  const by = tip.y - uy * 8;
  return `<path d="M ${fmt(tip.x)} ${fmt(tip.y)} L ${fmt(bx - uy * 4)} ${fmt(by + ux * 4)} L ${fmt(tip.x - ux * 6)} ${fmt(tip.y - uy * 6)} L ${fmt(bx + uy * 4)} ${fmt(by - ux * 4)} Z" fill="${INK}" stroke="none"/>`;
}

function edgeSvg(e: PositionedEdge, prefix: string, inline: boolean): string {
  const pts = e.points;
  if (pts.length < 2) return '';
  const d = pts.map((p, i) => `${i ? 'L' : 'M'} ${fmt(p.x)} ${fmt(p.y)}`).join(' ');
  const dash = e.spec.style === 'dotted' ? '2 3' : e.spec.style === 'dashed' || e.spec.dashed ? '6 4' : '';
  const end = e.spec.arrow !== 'none';
  const start = e.spec.arrow === 'both';
  const markers = inline ? '' : `${end ? ` marker-end="url(#${prefix}-arrow)"` : ''}${start ? ` marker-start="url(#${prefix}-arrow-start)"` : ''}`;
  const heads = !inline ? '' : (end ? arrowHead(pts[pts.length - 1], pts[pts.length - 2]) : '') + (start ? arrowHead(pts[0], pts[1]) : '');
  return `<path d="${d}" fill="none" stroke="${INK}" stroke-width="${GEO.wire}" stroke-linejoin="round"${dash ? ` stroke-dasharray="${dash}"` : ''}${markers}/>${heads}`;
}

export function renderBody(layout: DiagramLayout, opts: SystemRenderOptions = {}): { defs: string; body: string } {
  const data = layout.systemData as MlSystemData;
  const prefix = idBase(opts);
  const title = data.title ? line(data.title.text, layout.width / 2, data.title.y + 10, TYPE.title, { weight: 700 }) : '';
  if (data.plotSvg) return { defs: '', body: data.plotSvg + title };

  const dimGroup = (id?: string): boolean => {
    for (let g = id ? layout.groupMap.get(id) : undefined; g; g = g.spec.parent ? layout.groupMap.get(g.spec.parent) : undefined) {
      if (g.spec.dimmed) return true;
    }
    return false;
  };
  const dimNode = (id: string) => {
    const n = layout.nodeMap.get(id);
    return n ? Boolean(n.spec.dimmed) || dimGroup(n.spec.group) : dimGroup(id);
  };
  const fade = (svg: string, dim: boolean) => (dim && svg ? `<g opacity="${GEO.dimOpacity}">${svg}</g>` : svg);
  const inline = Boolean(opts.inlineArrowheads);

  const marker = (id: string, refX: number, d: string) =>
    `<marker id="${id}" markerUnits="userSpaceOnUse" markerWidth="9" markerHeight="9" refX="${refX}" refY="4.5" orient="auto"><path d="${d}" fill="${INK}"/></marker>`;
  const defs = inline || !layout.edges.length ? '' :
    marker(`${prefix}-arrow`, 8, 'M 0 0.5 L 8 4.5 L 0 8.5 L 2 4.5 Z') +
    marker(`${prefix}-arrow-start`, 1, 'M 9 0.5 L 1 4.5 L 9 8.5 L 7 4.5 Z');

  const body = [
    ...layout.groups.filter((g) => !(g.depth > 0 && !g.spec.label && !data.zones.includes(g.spec.id)
      && layout.nodes.filter((n) => n.spec.group === g.spec.id).length === 1
      && !layout.groups.some((c) => c.spec.parent === g.spec.id))).map((g) => fade(groupSvg(g, data.zones.includes(g.spec.id)), dimGroup(g.spec.id))),
    ...layout.edges.map((e) => fade(edgeSvg(e, prefix, inline), dimNode(e.spec.from) && dimNode(e.spec.to))),
    ...layout.nodes.map((n) => fade(nodeSvg(n), dimNode(n.spec.id))),
    ...layout.edges.map((e) => {
      const b = e.labelBox;
      if (!b || !e.spec.label) return '';
      return fade(line(e.spec.label, b.x + b.width / 2, b.y + b.height / 2, TYPE.edge), dimNode(e.spec.from) && dimNode(e.spec.to));
    }),
    ...data.repeats.map((t) => fade(textItem(t), dimGroup(t.groupId))),
    ...data.nestedLabels.map((t) => fade(textItem(t, { weight: 700, align: 'left', fill: '#4B5563' }), dimGroup(t.groupId))),
    ...data.titles.map((t) => fade(textItem(t), dimGroup(t.groupId))),
    title,
    ...data.caption.map((t) => line(t.text, layout.width / 2, t.y + 7.5, t.fontSize, { fill: '#4B5563' })),
  ].join('\n');
  return { defs, body };
}

export function renderSvg(layout: DiagramLayout, opts: SystemRenderOptions = {}): string {
  const { defs, body } = renderBody(layout, opts);
  const w = fmt(layout.width);
  const h = fmt(layout.height);
  const label = layout.spec.title ? ` <title>${escapeXml(layout.spec.title)}</title>` : '';
  const background = opts.transparent ? '' : `<rect x="0" y="0" width="${w}" height="${h}" fill="#FFFFFF"/>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" version="1.1" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${label}${defs ? `<defs>${defs}</defs>` : ''}${background}\n${body}\n</svg>`;
}
