import type { DiagramLayout, DiagramSpec, PlotSpec, SemanticRole } from '../../core/schema';
import { fmt, hasMathSyntax, measureRichLine, ownLookup, renderRichLineSvg, sanitizeSvgColor } from '../../core/math';
import { COLOR, FONT, PLOT, PLOT_PALETTE, RAMPS, TYPE, inkOn, mix } from './tokens';

type CorePlot = NonNullable<DiagramLayout['plot']>;
type Kind = CorePlot['labels'][number]['kind'];
type Align = 'start' | 'middle' | 'end';
type Label = CorePlot['labels'][number] & { fill: string; weight: number; align: Align };
type PlotOf<K extends PlotSpec['kind']> = Extract<PlotSpec, { kind: K }>;
type Cartesian = PlotOf<'bar' | 'grouped-bar' | 'line' | 'scatter'>;
interface Rect { x: number; y: number; width: number; height: number }

const SIZE = { tick: 10, axis: 10.5, value: 10.5, legend: 10.5, note: 10 } as const;
const GRID_W = 1;

const mWidth = (t: string, size: number, bold = false) => measureRichLine(t, size, bold).width;
const line = (x1: number, y1: number, x2: number, y2: number, stroke: string, w = 1, extra = '') =>
  `<line x1="${fmt(x1)}" y1="${fmt(y1)}" x2="${fmt(x2)}" y2="${fmt(y2)}" stroke="${stroke}" stroke-width="${w}"${extra}/>`;
const hit = (a: Rect, b: Rect, m = 0) =>
  a.x - m < b.x + b.width && a.x + a.width + m > b.x && a.y - m < b.y + b.height && a.y + a.height + m > b.y;
const dashAttr = (s?: string) => (s === 'dashed' ? ' stroke-dasharray="5 4"' : s === 'dotted' ? ' stroke-dasharray="1.5 3.5" stroke-linecap="round"' : '');
const isHex = (c: string) => /^#[0-9a-f]{6}$/i.test(c);
/** Series hue darkened just enough to be read as text. */
const inkFrom = (c: string) => (isHex(c) ? mix(c, '#111827', 0.28) : COLOR.title);

/** Accumulates marks and labels; `finish` guarantees every label is inside the canvas. */
class Canvas {
  readonly marks: string[] = [];
  readonly labels: Label[] = [];
  readonly busy: Rect[] = [];

  box(kind: Kind, text: string, x: number, cy: number, size: number, o: { align?: Align; weight?: number; fill?: string; angle?: number } = {}): Label {
    const { align = 'middle', weight = 400, fill = COLOR.muted, angle = 0 } = o;
    const m = measureRichLine(text, size, weight >= 600);
    const h = Math.max(size * 1.2, m.height * 0.96);
    const cx = align === 'start' ? x + m.width / 2 : align === 'end' ? x - m.width / 2 : x;
    const rad = (angle * Math.PI) / 180, c = Math.abs(Math.cos(rad)), s = Math.abs(Math.sin(rad));
    const w = m.width * c + h * s, hh = m.width * s + h * c;
    return { kind, text, size, bold: weight >= 600, ink: 'axis', angle, fill, weight, align, x: cx - w / 2, y: cy - hh / 2, width: w, height: hh };
  }
  add(...args: Parameters<Canvas['box']>): Label {
    const l = this.box(...args);
    this.labels.push(l);
    return l;
  }
  /** Takes the first candidate that is clear of everything placed so far. */
  settle(candidates: Label[], margin = 1.5, force = false): Label | undefined {
    const free = candidates.find((c) => !this.busy.some((b) => hit(c, b, margin)));
    const pick = free ?? (force ? candidates[0] : undefined);
    if (pick) { this.labels.push(pick); this.busy.push(pick); }
    return pick;
  }

  finish(spec: DiagramSpec, minW: number, bottom: number, pad: number, core: Partial<CorePlot> & Pick<CorePlot, 'area'>): DiagramLayout {
    if (spec.caption) {
      const y = Math.max(bottom, ...this.labels.map((l) => l.y + l.height)) + 18;
      this.add('caption', spec.caption, pad, y, TYPE.caption, { align: 'start' });
    }
    const dx = Math.ceil(Math.max(0, pad / 2 - Math.min(...this.labels.map((l) => l.x))));
    const labels = this.labels.map((l) => ({ ...l, x: l.x + dx }));
    const right = Math.max(...labels.map((l) => l.x + l.width), 0) + Math.min(pad, 16);
    const low = Math.max(bottom, ...labels.map((l) => l.y + l.height));
    const marks = dx ? [`<g transform="translate(${dx} 0)">${this.marks.join('')}</g>`] : this.marks;
    return {
      system: 'clean-flow',
      systemData: { cleanPlot: { marks, labels } satisfies CleanPlotData },
      plot: {
        horizontal: false, isBar: false, series: [], grid: '', axes: '', traces: [], bars: [], symbols: [],
        errors: '', errorStems: '', errorCaps: '', ...core, area: { ...core.area, x: core.area.x + dx }, labels,
      },
      spec, width: Math.ceil(Math.max(minW + dx, right)), height: Math.ceil(low + pad),
      offsetX: 0, offsetY: 0, headerHeight: 0,
      nodes: [], groups: [], edges: [], nodeMap: new Map(), groupMap: new Map(),
    };
  }
}

export interface CleanPlotData { marks: string[]; labels: Label[] }

function drawLabel(l: Label): string {
  const cx = l.x + l.width / 2, cy = l.y + l.height / 2;
  const plain = !l.angle && !hasMathSyntax(l.text);
  const x = plain && l.align === 'start' ? l.x : plain && l.align === 'end' ? l.x + l.width : cx;
  const svg = renderRichLineSvg(l.text, x, cy, {
    fontSize: l.size, fontFamily: FONT, fontWeight: l.weight, fill: l.fill, align: plain && l.align !== 'middle' ? 'left' : 'center',
  });
  const anchored = plain && l.align === 'end' ? svg.replace('text-anchor="start"', 'text-anchor="end"') : svg;
  return l.angle ? `<g transform="rotate(${fmt(l.angle)} ${fmt(cx)} ${fmt(cy)})">${anchored}</g>` : anchored;
}

export function renderCleanPlot(layout: DiagramLayout): string {
  const data = layout.systemData!.cleanPlot as CleanPlotData;
  return [...data.marks, ...data.labels.map(drawLabel)].join('\n');
}

// ───────────────────────────── scales ─────────────────────────────

function niceStep(span: number, count: number): number {
  const raw = span / count || 1;
  const mag = 10 ** Math.floor(Math.log10(raw));
  return ([1, 2, 2.5, 5, 10].find((m) => m * mag >= raw * 0.999) ?? 10) * mag;
}
function ticksIn(lo: number, hi: number, step: number): number[] {
  const out: number[] = [];
  if (!Number.isFinite(lo) || !Number.isFinite(hi) || !Number.isFinite(step) || step <= 0) return out;
  const start = Math.ceil(lo / step - 1e-9);
  for (let i = 0; i < 32; i++) {
    const k = start + i;
    if (i > 0 && k === start + i - 1) break;
    const v = k * step;
    if (v > hi + step * 1e-6) break;
    out.push(Number(v.toPrecision(12)));
  }
  return out;
}

interface Axis { domain: [number, number]; ticks: number[]; log: boolean }

function axisFor(values: number[], fixed: [number, number] | undefined, log: boolean, mode: 'zero' | 'auto' | 'tight', count = 5): Axis {
  let lo = Math.min(...values), hi = Math.max(...values);
  if (log) {
    const pos = values.filter((v) => v > 0);
    lo = fixed?.[0] ?? 10 ** Math.floor(Math.log10(Math.min(...pos)) + 1e-9);
    hi = fixed?.[1] ?? 10 ** Math.ceil(Math.log10(Math.max(...pos)) - 1e-9);
    if (lo >= hi) hi = lo * 10;
    const e0 = Math.floor(Math.log10(lo) + 1e-9), e1 = Math.ceil(Math.log10(hi) - 1e-9);
    const every = Math.max(1, Math.ceil((e1 - e0) / 6));
    const muls = e1 - e0 <= 2 ? [1, 2, 5] : [1];
    const ticks: number[] = [];
    for (let e = e0; e <= e1; e += every) for (const m of muls) {
      const v = Number((m * 10 ** e).toPrecision(12));
      if (v >= lo * 0.9999 && v <= hi * 1.0001) ticks.push(v);
    }
    return { domain: [lo, hi], ticks, log };
  }
  if (fixed) return { domain: fixed, ticks: ticksIn(fixed[0], fixed[1], niceStep(fixed[1] - fixed[0], count)), log };
  if (mode === 'zero' || (mode === 'auto' && lo >= 0 && lo < hi * 0.5)) { lo = Math.min(0, lo); hi = Math.max(0, hi); }
  if (lo === hi) { const d = Math.abs(lo) * 0.1 || 1; if (mode !== 'zero') lo -= d; hi += d; }
  const step = niceStep(hi - lo, count);
  // Points never sit on the frame of a range that does not start at zero.
  if (mode === 'auto' && lo !== 0 && lo - Math.floor(lo / step + 1e-9) * step < step * 0.08) lo -= step * 0.1;
  if (mode !== 'tight') { lo = Math.floor(lo / step + 1e-9) * step; hi = Math.ceil(hi / step - 1e-9) * step; }
  return { domain: [lo, hi], ticks: ticksIn(lo, hi, step), log };
}

function scaleOf(a: Axis, p0: number, p1: number) {
  const f = a.log ? (v: number) => Math.log10(Math.max(v, a.domain[0])) : (v: number) => v;
  const d0 = f(a.domain[0]), d1 = f(a.domain[1]);
  return (v: number) => p0 + ((f(v) - d0) / (d1 - d0 || 1)) * (p1 - p0);
}

function compact(v: number): string {
  const a = Math.abs(v);
  if (a >= 1e9) return `${Number((v / 1e9).toPrecision(3))}B`;
  if (a >= 1e6) return `${Number((v / 1e6).toPrecision(3))}M`;
  if (a >= 1e4) return `${Number((v / 1e3).toPrecision(3))}k`;
  if (a > 0 && a < 1e-3) return v.toExponential(0).replace('e-', 'e−');
  return String(Number(v.toPrecision(a >= 1000 ? 5 : 4))).replace('-', '−');
}
/** Decimal places that let a set of small numbers line up (0.70 beside 0.61). */
function decimalsOf(values: number[]): number | undefined {
  if (!values.length || values.some((v) => Math.abs(v) >= 1000 || (v !== 0 && Math.abs(v) < 0.001))) return undefined;
  return Math.min(3, Math.max(...values.map((v) => (String(Number(v.toPrecision(4))).split('.')[1] ?? '').length)));
}
function numberText(v: number, unit = '', format?: string, decimals?: number): string {
  const fixed = format?.match(/(\d)f/) ?? (decimals === undefined ? undefined : ['', String(decimals)]);
  const body = fixed ? v.toFixed(Number(fixed[1])).replace('-', '−') : compact(v);
  const suffix = unit || (format?.includes('%') ? '%' : '');
  return body + (suffix && /^[a-zA-Z]{2,}/.test(suffix) ? ` ${suffix}` : suffix);
}

// ───────────────────────────── shared chrome ─────────────────────────────

function header(c: Canvas, spec: DiagramSpec, pad: number): number {
  let y = pad;
  if (spec.title) { c.add('title', spec.title, pad, y + 10, TYPE.title, { align: 'start', weight: 650, fill: COLOR.title }); y += 23; }
  if (spec.subtitle) { c.add('subtitle', spec.subtitle, pad, y + 7, TYPE.subtitle, { align: 'start' }); y += 16; }
  return y + (spec.title || spec.subtitle ? 14 : 0);
}

const cueWidth = (better: 'higher' | 'lower') => mWidth(`${better} is better`, SIZE.note) + 16;

function drawCue(c: Canvas, better: 'higher' | 'lower', right: number, cy: number): void {
  const label = c.add('axis', `${better} is better`, right, cy, SIZE.note, { align: 'end' });
  const x = label.x - 11, s = better === 'higher' ? -1 : 1;
  c.marks.push(`<path d="M${fmt(x)} ${fmt(cy - 4.5 * s)}V${fmt(cy + 4.5 * s)}M${fmt(x - 3)} ${fmt(cy + 1.5 * s)}L${fmt(x)} ${fmt(cy + 4.5 * s)}L${fmt(x + 3)} ${fmt(cy + 1.5 * s)}" fill="none" stroke="${COLOR.muted}" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"/>`);
}

interface Entry { name: string; color: string; style?: string; kind: 'swatch' | 'line' | 'dot'; marker?: string }

function drawEntry(c: Canvas, e: Entry, x: number, cy: number): void {
  if (e.kind === 'swatch') c.marks.push(`<rect x="${fmt(x)}" y="${fmt(cy - 5)}" width="10" height="10" rx="3" ry="3" fill="${e.color}"/>`);
  else {
    if (e.kind === 'line') c.marks.push(line(x, cy, x + 16, cy, e.color, 2, dashAttr(e.style) || ' stroke-linecap="round"'));
    if (e.marker !== 'none') c.marks.push(symbol(e.marker, x + (e.kind === 'line' ? 8 : 5), cy, 3.4, e.color));
  }
  c.add('legend', e.name, x + (e.kind === 'line' ? 22 : 15), cy, SIZE.legend, { align: 'start', fill: '#334155' });
}
const entryWidth = (e: Entry) => mWidth(e.name, SIZE.legend) + (e.kind === 'line' ? 22 : 15);

function legendRows(entries: Entry[], x0: number, x1: number): Array<{ e: Entry; x: number; row: number }> {
  let x = x0, row = 0;
  return entries.map((e) => {
    const w = entryWidth(e);
    if (x > x0 && x + w > x1) { x = x0; row++; }
    const at = { e, x, row };
    x += w + 18;
    return at;
  });
}

function symbol(kind: string | undefined, x: number, y: number, r: number, fill: string): string {
  const ring = ' stroke="#FFFFFF" stroke-width="1.3" stroke-linejoin="round"';
  if (kind === 'square') return `<rect x="${fmt(x - r * 0.9)}" y="${fmt(y - r * 0.9)}" width="${fmt(r * 1.8)}" height="${fmt(r * 1.8)}" rx="1" ry="1" fill="${fill}"${ring}/>`;
  if (kind === 'triangle') return `<path d="M${fmt(x)} ${fmt(y - r * 1.2)}L${fmt(x + r * 1.1)} ${fmt(y + r * 0.8)}H${fmt(x - r * 1.1)}Z" fill="${fill}"${ring}/>`;
  if (kind === 'diamond') return `<path d="M${fmt(x)} ${fmt(y - r * 1.25)}L${fmt(x + r * 1.25)} ${fmt(y)}L${fmt(x)} ${fmt(y + r * 1.25)}L${fmt(x - r * 1.25)} ${fmt(y)}Z" fill="${fill}"${ring}/>`;
  return `<circle cx="${fmt(x)}" cy="${fmt(y)}" r="${fmt(r)}" fill="${fill}"${ring}/>`;
}

function wrapWords(t: string, size: number, max: number): string[] {
  if (hasMathSyntax(t)) return t.split('\n');
  return t.split('\n').flatMap((para) => para.split(' ').reduce<string[]>((out, w) => {
    const joined = out.length ? `${out[out.length - 1]} ${w}` : w;
    if (out.length && mWidth(joined, size) <= max) out[out.length - 1] = joined;
    else out.push(w);
    return out;
  }, []));
}

const ROLE_INK: Partial<Record<SemanticRole, string>> = {
  attention: '#4F46E5', accent: '#4F46E5', encoder: '#0EA5E9', memory: '#0EA5E9', decoder: '#10B981', output: '#10B981', loss: '#E11D48',
};

/** Slots skip any hue an author already pinned to a named entity, so two entities never share one color. */
function palette(p: { entityColors?: Record<string, string> }): readonly string[] {
  const pinned = new Set(Object.values(p.entityColors ?? {}).map((c) => sanitizeSvgColor(c)?.toUpperCase()));
  const free = PLOT_PALETTE.filter((c) => !pinned.has(c));
  return free.length ? free : PLOT_PALETTE;
}

/** Color threading: explicit color, then entity map, then shared slot. */
function threaded(p: { entityColors?: Record<string, string>; entitySlots?: Record<string, number> }, name: string, explicit?: string): string | undefined {
  const direct = sanitizeSvgColor(explicit) ?? sanitizeSvgColor(ownLookup(p.entityColors, name));
  if (direct) return direct;
  const slot = ownLookup(p.entitySlots, name);
  return slot === undefined ? undefined : palette(p)[slot % palette(p).length];
}

// ───────────────────────────── bar, grouped-bar, line, scatter ─────────────────────────────

interface BarMark { cat: number; series: number; value: number; error: number; dots: number[]; label?: string; color: string; strong: boolean }

function barPath(x: number, y: number, w: number, h: number, end: 'top' | 'bottom' | 'left' | 'right'): string {
  const r = Math.max(0, Math.min(4, end === 'top' || end === 'bottom' ? Math.min(w / 2, h) : Math.min(h / 2, w)));
  const a = (on: boolean, ex: number, ey: number) => (on ? `A${fmt(r)} ${fmt(r)} 0 0 1 ${fmt(ex)} ${fmt(ey)}` : `L${fmt(ex)} ${fmt(ey)}`);
  const tl = end === 'top' || end === 'left', tr = end === 'top' || end === 'right';
  const br = end === 'bottom' || end === 'right', bl = end === 'bottom' || end === 'left';
  const k = (on: boolean) => (on ? r : 0);
  return `M${fmt(x + k(tl))} ${fmt(y)}H${fmt(x + w - k(tr))}${a(tr, x + w, y + k(tr))}V${fmt(y + h - k(br))}${a(br, x + w - k(br), y + h)}H${fmt(x + k(bl))}${a(bl, x, y + h - k(bl))}V${fmt(y + k(tl))}${a(tl, x + k(tl), y)}Z`;
}

function computeCartesian(spec: DiagramSpec, p: Cartesian): DiagramLayout {
  const c = new Canvas();
  const pad = spec.padding ?? 32;
  const isBar = p.kind === 'bar' || p.kind === 'grouped-bar';
  const horizontal = isBar && p.orientation === 'horizontal';
  const log = p.yScale === 'log';
  const cats = p.kind === 'bar' ? p.bars.map((b) => b.label) : p.kind === 'grouped-bar' ? p.categories : [];

  // Color: one indigo focal bar against slate neutrals, or the categorical palette for multi-series.
  const colors: string[] = [];
  const bars: BarMark[] = [];
  if (p.kind === 'bar') {
    const focal = p.bars.some((b) => b.highlight || (b.role && ROLE_INK[b.role]));
    p.bars.forEach((b, i) => {
      const color = threaded(p, b.label, b.color) ?? (b.role && ROLE_INK[b.role]) ?? (!focal || b.highlight ? PLOT.accent : PLOT.neutral);
      colors.push(color);
      bars.push({ cat: i, series: 0, value: b.value, error: b.error ?? 0, dots: b.points ?? [], label: b.valueLabel, color, strong: Boolean(b.highlight) || color === PLOT.accent });
    });
  } else {
    const focal = p.kind === 'grouped-bar' && p.series.some((s) => s.highlight);
    const taken = new Set(p.series.flatMap((s) => { const own = threaded(p, s.name, s.color); return own ? [own.toUpperCase()] : []; }));
    p.series.forEach((s, i) => {
      const own = threaded(p, s.name, s.color);
      let color = own ?? (focal && p.kind === 'grouped-bar' ? (p.series[i].highlight ? PLOT.accent : ['#CBD5E1', '#94A3B8', '#64748B', '#475569'][i % 4]) : palette(p)[i % palette(p).length]);
      if (!own && taken.has(color)) color = PLOT_PALETTE.find((x) => !taken.has(x)) ?? color;
      taken.add(color.toUpperCase());
      colors.push(color);
    });
    if (p.kind === 'grouped-bar') p.series.forEach((s, si) => s.values.forEach((value, cat) =>
      bars.push({ cat, series: si, value, error: s.errors?.[cat] ?? 0, dots: s.points?.[cat] ?? [], color: colors[si], strong: Boolean(s.highlight) })));
  }
  const nSeries = p.kind === 'grouped-bar' ? p.series.length : 1;
  const lines = p.kind === 'line' || p.kind === 'scatter' ? p.series : [];

  // Value axes
  const left: number[] = [], rightVals: number[] = [];
  for (const b of bars) left.push(b.value + b.error, b.value - b.error, ...b.dots.filter((v) => !log || v > 0));
  for (const s of lines) for (const d of s.points) {
    (s.yAxis === 'right' ? rightVals : left).push(d.y + (d.error ?? 0), d.y - (d.error ?? 0), ...(d.band ?? []));
  }
  if (p.baseline?.axis === 'y') left.push(p.baseline.value);
  for (const a of p.annotations ?? []) left.push(a.y);
  const yAxis = axisFor(left.length ? left : [0, 1], p.yDomain, log, isBar ? 'zero' : 'auto', horizontal ? 4 : 5);
  const y2Axis = rightVals.length ? axisFor(rightVals, p.y2Domain, false, 'auto') : undefined;

  // Category or numeric x
  const xs = lines.flatMap((s) => s.points.map((d) => d.x));
  const xCats = xs.some((v) => typeof v === 'string') ? [...new Set(xs.map(String))] : undefined;
  const xAxis = lines.length && !xCats
    ? axisFor([...(xs as number[]), ...(p.baseline?.axis === 'x' ? [p.baseline.value] : [])], p.xDomain, p.xScale === 'log', p.kind === 'scatter' ? 'auto' : 'tight')
    : undefined;

  const barDecimals = decimalsOf(bars.map((b) => b.value));
  const valueText = (b: BarMark) => b.label ?? numberText(b.value, p.yUnit, p.yFormat, barDecimals);
  const valueW = p.showValues && isBar ? Math.max(0, ...bars.map((b) => mWidth(valueText(b), SIZE.value, true))) : 0;
  const slot = horizontal ? 0 : Math.max(p.kind === 'grouped-bar' ? 18 : 40, valueW + 5);
  const wordW = Math.max(0, ...cats.flatMap((t) => (hasMathSyntax(t) ? [t] : t.split(/\s+/))).map((w) => mWidth(w, SIZE.tick)));
  const pitch = Math.max(slot * nSeries + (p.kind === 'grouped-bar' ? 24 : 20), wordW + 10);

  // Margins
  const yText = yAxis.ticks.map((t) => numberText(t, p.yUnit, p.yFormat, yAxis.log ? undefined : decimalsOf(yAxis.ticks)));
  const y2Text = y2Axis?.ticks.map((t) => numberText(t, p.y2Unit, undefined, decimalsOf(y2Axis.ticks))) ?? [];
  const catWrap = 130;
  const catLines = horizontal ? cats.map((t) => wrapWords(t, SIZE.axis, catWrap)) : [];
  const x0 = pad + (horizontal
    ? Math.max(...catLines.flat().map((t) => mWidth(t, SIZE.axis))) + 10
    : Math.max(...yText.map((t) => mWidth(t, SIZE.tick))) + 8);
  const direct = Boolean(p.directLabels) && lines.length > 0;
  const baseText = p.baseline?.label;
  const baseOutside = Boolean(baseText) && p.baseline!.axis === 'y' && !horizontal && !direct && !y2Axis;
  const legendMode = isBar && p.kind === 'bar' ? 'none' : direct ? 'none' : p.legend ?? 'none';
  const entries: Entry[] = p.kind === 'bar' ? [] : p.series.map((s, i) => ({
    name: s.name, color: colors[i],
    kind: isBar ? 'swatch' : p.kind === 'line' || ('connect' in s && s.connect) ? 'line' : 'dot',
    style: 'style' in s ? s.style : undefined, marker: 'marker' in s ? s.marker : undefined,
  }));
  const legendW = Math.max(0, ...entries.map(entryWidth));
  const margin = Math.max(
    horizontal && p.showValues ? valueW + 10 : 6,
    direct ? Math.max(...lines.map((s) => mWidth(s.name, SIZE.legend, true))) + 12 : 0,
    baseOutside ? Math.min(110, mWidth(baseText!, SIZE.note)) + 8 : 0,
    y2Axis ? Math.max(...y2Text.map((t) => mWidth(t, SIZE.tick))) + 10 : 0,
    legendMode === 'right' ? legendW + 18 : 0
  );
  const naturalInner = isBar && !horizontal ? Math.max(230, cats.length * pitch) : 330;
  const W = p.width ?? Math.ceil(Math.max(340, x0 + naturalInner + margin + pad));
  const x1 = Math.max(x0 + 90, W - pad - margin);

  // Header rows: metric name on the left, direction cue on the right, then the legend.
  const top = header(c, spec, pad);
  let y = top;
  const valueTitle = horizontal ? undefined : p.yLabel;
  const rightEdge = Math.max(x1 + (y2Axis ? margin : 0), W - pad);
  const used = valueTitle ? mWidth(valueTitle, SIZE.axis) : 0;
  const cueInline = p.better && !p.y2Label && (!valueTitle || pad + used + 18 + cueWidth(p.better) <= rightEdge);
  if (valueTitle || p.y2Label || cueInline) {
    if (valueTitle) c.add('axis', valueTitle, pad, y + 7, SIZE.axis, { align: 'start' });
    if (p.y2Label && y2Axis) {
      const fits = pad + used + 18 + mWidth(p.y2Label, SIZE.axis) <= rightEdge;
      if (!fits) y += 16;
      c.add('axis', p.y2Label, rightEdge, y + 7, SIZE.axis, { align: 'end' });
    }
    if (cueInline) drawCue(c, p.better!, rightEdge, y + 7);
    y += 20;
  }
  if (p.better && !cueInline) { drawCue(c, p.better, pad + cueWidth(p.better), y + 7); y += 20; }
  if (legendMode === 'top' && entries.length) {
    const rows = legendRows(entries, pad, rightEdge);
    for (const r of rows) drawEntry(c, r.e, r.x, y + 8 + r.row * 18);
    y += (rows[rows.length - 1].row + 1) * 18 + 4;
  }
  if (horizontal && baseText) y += 14;
  const y0 = y + 6;

  // Bottom furniture
  const n = cats.length || xCats?.length || 0;
  const band = !horizontal && n ? (x1 - x0) / n : 0;
  const bottomCats = isBar ? cats : xCats ?? [];
  const wrapped = bottomCats.map((t) => wrapWords(t, SIZE.tick, band - 6));
  const tilt = !horizontal && wrapped.some((ls) => ls.length > 3 || ls.some((l) => mWidth(l, SIZE.tick) > band - 2));
  const tiltW = tilt ? Math.max(...bottomCats.map((t) => mWidth(t, SIZE.tick))) : 0;
  const tickH = horizontal ? 18 : tilt ? tiltW * 0.6 + 16 : Math.max(1, ...wrapped.map((w) => w.length)) * 12.5 + 8;
  const lowerTitle = horizontal ? p.yLabel : p.xLabel;
  const below = tickH + (lowerTitle ? 19 : 0);

  const sig = !horizontal && isBar ? p.significance ?? [] : [];
  const headroom = (isBar && p.showValues && !horizontal ? 17 : 4) + sig.length * 19;
  // Charts share one natural height whatever their furniture, so neighbours in a row line up.
  const fill = 262 - (y0 - top) - below;
  const natural = horizontal
    ? Math.max(cats.length * (nSeries > 1 ? nSeries * 17 + 16 : 34), Math.min(fill, cats.length * 44))
    : Math.max(150, fill) + Math.max(0, sig.length - 1) * 19;
  const areaH = p.height ? Math.max(90, headroom + 48, p.height - y0 - below - pad) : natural;
  const y1 = y0 + areaH;
  const area = { x: x0, y: y0, width: x1 - x0, height: areaH };
  const vy = horizontal ? scaleOf(yAxis, x0, x1) : scaleOf(yAxis, y1, y0 + headroom);
  const vy2 = y2Axis && scaleOf(y2Axis, y1, y0 + headroom);
  const inset = p.kind === 'line' ? 10 : 6;
  const vx = xAxis ? scaleOf(xAxis, x0 + inset, x1 - inset) : (v: number) => v;
  const catAt = (i: number) => x0 + (i + 0.5) * band;
  const px = (x: number | string) => (xCats ? catAt(Math.max(0, xCats.indexOf(String(x)))) : vx(Number(x)));

  // Grid and value ticks
  yAxis.ticks.forEach((t, i) => {
    const v = vy(t);
    if (p.grid !== false) c.marks.push(horizontal ? line(v, y0, v, y1, PLOT.grid, GRID_W) : line(x0, v, x1, v, PLOT.grid, GRID_W));
    if (horizontal) c.add('tick', yText[i], v, y1 + 11, SIZE.tick);
    else c.add('tick', yText[i], x0 - 8, v, SIZE.tick, { align: 'end' });
  });
  y2Axis?.ticks.forEach((t, i) => c.add('tick', y2Text[i], x1 + 8, vy2!(t), SIZE.tick, { align: 'start' }));
  const axisLine = () => c.marks.push(horizontal ? line(zero, y0, zero, y1, PLOT.axis, 1) : line(x0, zero, x1, zero, PLOT.axis, 1));
  const zero = !log && yAxis.domain[0] <= 0 && yAxis.domain[1] >= 0
    ? vy(0)
    : !log && yAxis.domain[1] < 0
      ? (horizontal ? x1 : y0 + headroom)
      : (horizontal ? x0 : y1);

  if (!isBar) axisLine();

  // Bars
  const barBox: Array<{ b: BarMark; box: Rect; tip: number; mid: number; upper: number }> = [];
  if (isBar) {
    const step = horizontal ? areaH / cats.length : band;
    const gapIn = nSeries > 1 ? 3 : 0;
    const thick = Math.max(3, Math.min(horizontal ? 24 : p.kind === 'bar' ? 52 : 38, (step * (nSeries > 1 ? 0.78 : 0.62) - gapIn * (nSeries - 1)) / nSeries));
    const total = thick * nSeries + gapIn * (nSeries - 1);
    const origin = log ? (horizontal ? x0 : y1) : Math.min(Math.max(vy(0), Math.min(vy(yAxis.domain[0]), vy(yAxis.domain[1]))), Math.max(vy(yAxis.domain[0]), vy(yAxis.domain[1])));
    for (const b of bars) {
      const center = (horizontal ? y0 : x0) + (b.cat + 0.5) * step;
      const start = center - total / 2 + b.series * (thick + gapIn);
      const v = vy(Math.min(yAxis.domain[1], Math.max(yAxis.domain[0], b.value)));
      const len = Math.abs(v - origin);
      const mid = start + thick / 2;
      let box: Rect;
      const isZeroVal = !log && Math.abs(b.value) < 1e-12;
      const negative = b.value < 0 && !log;
      if (isZeroVal) {
        const inward = yAxis.domain[1] <= 0;
        box = horizontal
          ? { x: inward ? origin - 2 : origin, y: start, width: 2, height: thick }
          : { x: start, y: inward ? origin : origin - 2, width: thick, height: 2 };
        c.marks.push(`<rect x="${fmt(box.x)}" y="${fmt(box.y)}" width="${fmt(box.width)}" height="${fmt(box.height)}" rx="1" ry="1" fill="${b.color}"/>`);
      } else if (len < 2) {
        box = horizontal
          ? { x: negative ? origin - 2 : origin, y: start, width: 2, height: thick }
          : { x: start, y: negative ? origin : origin - 2, width: thick, height: 2 };
        c.marks.push(`<rect x="${fmt(box.x)}" y="${fmt(box.y)}" width="${fmt(box.width)}" height="${fmt(box.height)}" rx="1" ry="1" fill="${b.color}"/>`);
      } else {
        box = horizontal ? { x: Math.min(v, origin), y: start, width: len, height: thick } : { x: start, y: Math.min(v, origin), width: thick, height: len };
        const end = horizontal ? (negative ? 'left' : 'right') : negative ? 'bottom' : 'top';
        c.marks.push(`<path d="${barPath(box.x, box.y, box.width, box.height, end)}" fill="${b.color}"/>`);
      }
      const dark = isHex(b.color) ? mix(b.color, '#111827', 0.55) : COLOR.title;
      if (b.error) {
        const [a, z] = [vy(b.value - b.error), vy(b.value + b.error)];
        const cap = Math.min(4, thick / 3);
        c.marks.push(horizontal
          ? line(a, mid, z, mid, dark, 1.2) + line(a, mid - cap, a, mid + cap, dark, 1.2) + line(z, mid - cap, z, mid + cap, dark, 1.2)
          : line(mid, a, mid, z, dark, 1.2) + line(mid - cap, a, mid + cap, a, dark, 1.2) + line(mid - cap, z, mid + cap, z, dark, 1.2));
      }
      const dots = b.dots.filter((v2) => !log || v2 > 0);
      dots.forEach((v2, i) => {
        const j = dots.length > 1 ? (i / (dots.length - 1) - 0.5) * thick * 0.55 : 0;
        const [dx, dy] = horizontal ? [vy(v2), mid + j] : [mid + j, vy(v2)];
        c.marks.push(`<circle cx="${fmt(dx)}" cy="${fmt(dy)}" r="2.2" fill="#FFFFFF" stroke="${dark}" stroke-width="1"/>`);
      });
      const reach = [b.value, b.value + b.error, b.value - b.error, ...dots].map(vy);
      const top = horizontal === negative ? Math.min(v, ...reach) : Math.max(v, ...reach);
      const tip = len < 2 && !b.error && !dots.length
        ? (horizontal ? (negative ? box.x : box.x + 2) : (negative ? box.y + 2 : box.y))
        : top;
      const upper = horizontal ? Math.max(origin, box.x + box.width, ...reach) : Math.min(origin, box.y, ...reach);
      barBox.push({ b, box, tip, mid, upper });
      c.busy.push(box);
    }
    if (p.showValues) for (const { b, tip, mid } of barBox) {
      const negative = b.value < 0 && !log;
      const o = { weight: 600, fill: b.strong && isHex(b.color) ? inkFrom(b.color) : COLOR.title };
      const s = valueText(b);
      c.settle([SIZE.value, 9.5, 8.5].map((size) => (horizontal
        ? c.box('value', s, tip + (negative ? -6 : 6), mid, size, { ...o, align: negative ? 'end' : 'start' })
        : c.box('value', s, mid, tip + (negative ? 9 : -9), size, o))), 0.5);
    }
  }

  // Baseline sits under the data lines but over the bars
  if (p.baseline) {
    const dash = p.baseline.style === 'dotted' ? ' stroke-dasharray="1.5 3.5" stroke-linecap="round"' : ' stroke-dasharray="5 4"';
    const isX = p.baseline.axis === 'x';
    if (isX || horizontal) {
      const at = isX ? (xAxis ? vx(p.baseline.value) : x0) : vy(p.baseline.value);
      c.marks.push(line(at, y0, at, y1, COLOR.faint, 1.2, dash));
      if (baseText) {
        if (horizontal) c.add('baseline', baseText, at, y0 - 9, SIZE.note);
        else c.settle([c.box('baseline', baseText, at + 6, y0 + 8, SIZE.note, { align: 'start' }), c.box('baseline', baseText, at - 6, y0 + 8, SIZE.note, { align: 'end' })], 1, true);
      }
    } else {
      const at = vy(p.baseline.value);
      c.marks.push(line(x0, at, x1, at, COLOR.faint, 1.2, dash));
      if (baseText && baseOutside) {
        const ls = wrapWords(baseText, SIZE.note, 110);
        ls.forEach((t, i) => c.add('baseline', t, x1 + 8, at + (i - (ls.length - 1) / 2) * 12, SIZE.note, { align: 'start' }));
      } else if (baseText) c.settle([c.box('baseline', baseText, x0 + 6, at - 8, SIZE.note, { align: 'start' }), c.box('baseline', baseText, x0 + 6, at + 9, SIZE.note, { align: 'start' })], 1, true);
    }
  }

  // Lines and points
  const ends: Array<{ i: number; y: number }> = [];
  const pointLabels: Array<{ text: string; x: number; y: number; color: string }> = [];
  lines.forEach((s, i) => {
    const color = colors[i];
    const sy = s.yAxis === 'right' && vy2 ? vy2 : vy;
    const pts = s.points.map((d) => ({ d, x: px(d.x), y: sy(d.y) }));
    const connect = p.kind === 'line' ? s.connect !== false : s.connect === true;
    if (pts.some((q) => q.d.band)) {
      const b = pts.filter((q) => q.d.band);
      const up = b.map((q) => `${fmt(q.x)} ${fmt(sy(q.d.band![1]))}`), lo = b.map((q) => `${fmt(q.x)} ${fmt(sy(q.d.band![0]))}`).reverse();
      c.marks.push(`<path d="M${[...up, ...lo].join('L')}Z" fill="${color}" fill-opacity="0.12"/>`);
    }
    if (connect && pts.length > 1) {
      c.marks.push(`<path d="M${pts.map((q) => `${fmt(q.x)} ${fmt(q.y)}`).join('L')}" fill="none" stroke="${color}" stroke-width="2.2" stroke-linejoin="round" stroke-linecap="round"${dashAttr(s.style).replace(' stroke-linecap="round"', '')}/>`);
    }
    if (connect) for (let k = 1; k < pts.length; k++) {
      // Keep labels off the stroke itself.
      const a = pts[k - 1], b = pts[k], steps = Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / 5);
      for (let t = 1; t < steps; t++) c.busy.push({ x: a.x + ((b.x - a.x) * t) / steps - 1, y: a.y + ((b.y - a.y) * t) / steps - 1, width: 2, height: 2 });
    }
    for (const q of pts) {
      if (q.d.error) {
        const a = sy(q.d.y - q.d.error), z = sy(q.d.y + q.d.error);
        c.marks.push(line(q.x, a, q.x, z, color, 1.2) + line(q.x - 3, a, q.x + 3, a, color, 1.2) + line(q.x - 3, z, q.x + 3, z, color, 1.2));
      }
      const r = q.d.size ? Math.min(14, Math.max(2.5, Math.sqrt(q.d.size) * 1.4)) : (p.kind === 'scatter' ? 4.6 : 3.6) + (q.d.highlight ? 1.6 : 0);
      if (s.marker !== 'none') {
        c.marks.push(symbol(s.marker, q.x, q.y, r, color));
        c.busy.push({ x: q.x - r, y: q.y - r, width: r * 2, height: r * 2 });
      }
      const t = q.d.label ?? (p.showValues ? numberText(q.d.y, s.yAxis === 'right' ? p.y2Unit : p.yUnit, p.yFormat) : undefined);
      if (t) pointLabels.push({ text: t, x: q.x, y: q.y, color });
    }
    const last = pts.reduce((m, q) => (q.x > m.x ? q : m), pts[0]);
    ends.push({ i, y: last.y });
  });
  const around = (kind: Kind, text: string, x: number, yy: number, o: { weight?: number; fill?: string }): Label[] => {
    const w = mWidth(text, SIZE.note, (o.weight ?? 400) >= 600);
    const spots: Label[] = [];
    for (const d of [11, 17, 25, 36, 50, 66]) {
      for (const [dx, dy, align] of [[0, -1, 'middle'], [1, 0, 'start'], [0, 1, 'middle'], [-1, 0, 'end'], [0.8, -0.8, 'start'], [-0.8, -0.8, 'end'], [0.8, 0.8, 'start'], [-0.8, 0.8, 'end']] as const) {
        const l = c.box(kind, text, x + dx * d * 0.8, yy + dy * d, SIZE.note, { ...o, align });
        if (l.x >= x0 && l.x + w <= Math.max(x1, W - pad) + 2 && l.y >= y0 - 4 && l.y + l.height <= y1 - 1) spots.push(l);
      }
    }
    return spots.length ? spots : [c.box(kind, text, x, yy - 11, SIZE.note, o)];
  };
  for (const l of pointLabels) c.settle(around('point', l.text, l.x, l.y, { weight: 500, fill: inkFrom(l.color) }));
  if (direct) {
    const order = [...ends].sort((a, b) => a.y - b.y || a.i - b.i);
    const ys = order.map((e) => e.y);
    for (let k = 1; k < ys.length; k++) ys[k] = Math.max(ys[k], ys[k - 1] + 14);
    const over = Math.max(0, (ys[ys.length - 1] ?? 0) - (y1 - 5));
    for (let k = ys.length - 1; k >= 0; k--) ys[k] = Math.min(ys[k] - (k === ys.length - 1 ? over : 0), k < ys.length - 1 ? ys[k + 1] - 14 : Infinity);
    order.forEach((e, k) => c.add('legend', lines[e.i].name, x1 + 4, ys[k], SIZE.legend, { align: 'start', weight: 600, fill: inkFrom(colors[e.i]) }));
  }

  // Significance brackets stack upward above the bars they span
  const resolve = (ref: string) => {
    const [name, cat] = ref.includes('@') && !cats.includes(ref) ? ref.split('@') : [ref, undefined];
    if (cats.includes(ref)) return barBox.filter((m) => m.b.cat === cats.indexOf(ref));
    if (p.kind !== 'grouped-bar') return [];
    const si = p.series.findIndex((s) => s.name === name);
    return barBox.filter((m) => m.b.series === si && m.b.cat === (cat ? cats.indexOf(cat) : 0));
  };
  const roofs: Rect[] = [];
  sig.map((s) => ({ s, a: resolve(s.from), b: resolve(s.to) }))
    .filter((q) => q.a.length && q.b.length)
    .map((q) => {
      const mean = (l: typeof barBox) => l.reduce((t, m) => t + m.mid, 0) / l.length;
      const [lo, hi] = [mean(q.a), mean(q.b)].sort((m, k) => m - k);
      return { ...q, lo, hi };
    })
    .sort((a, b) => a.hi - a.lo - (b.hi - b.lo))
    .forEach(({ s, lo, hi }) => {
      const tops = barBox.filter((m) => m.mid >= lo - 1 && m.mid <= hi + 1).map((m) => m.upper - (p.showValues && m.b.value >= 0 ? 18 : 6));
      let at = Math.min(...tops) - 4;
      while (roofs.some((r) => hit({ x: lo, y: at - 14, width: hi - lo, height: 18 }, r))) at -= 3;
      c.marks.push(`<path d="M${fmt(lo)} ${fmt(at + 4)}V${fmt(at)}H${fmt(hi)}V${fmt(at + 4)}" fill="none" stroke="${COLOR.muted}" stroke-width="1.1" stroke-linejoin="round"/>`);
      const l = c.add('annotation', s.label, (lo + hi) / 2, at - (/^\*+$/.test(s.label) ? 4 : 8), SIZE.note, { weight: 600, fill: COLOR.title });
      roofs.push({ x: lo, y: at - 14, width: hi - lo, height: 18 });
      c.busy.push(l);
    });

  for (const a of p.annotations ?? []) {
    const cat = typeof a.x === 'string' ? cats.indexOf(a.x) : Math.round(a.x);
    const own = isBar ? barBox.filter((m) => m.b.cat === cat) : [];
    const across = own.length ? own.reduce((s, m) => s + m.mid, 0) / own.length : isBar ? (horizontal ? y0 : x0) + 10 : px(a.x);
    const [ax, ay] = horizontal ? [vy(a.y), across] : [across, vy(a.y)];
    const fill = (a.role && ROLE_INK[a.role]) ?? '#334155';
    const spots = around('annotation', a.text, ax, ay, { weight: 500, fill });
    if (a.dx !== undefined || a.dy !== undefined) spots.unshift(c.box('annotation', a.text, ax + (a.dx ?? 0), ay + (a.dy ?? -12), SIZE.note, { weight: 500, fill }));
    const l = c.settle(spots, 1.5, true)!;
    const cx = Math.min(l.x + l.width, Math.max(l.x, ax)), cy = Math.min(l.y + l.height, Math.max(l.y, ay));
    if (Math.hypot(cx - ax, cy - ay) > 13) c.marks.push(line(cx, cy, ax + (cx - ax) * 0.2, ay + (cy - ay) * 0.2, COLOR.faint, 1));
  }

  // Axis line: only the one the data stands on
  if (isBar) axisLine();

  // Category / x ticks
  if (horizontal) {
    const step = areaH / cats.length;
    catLines.forEach((ls, i) => ls.forEach((t, k) => c.add('tick', t, x0 - 10, y0 + (i + 0.5) * step + (k - (ls.length - 1) / 2) * 12.5, SIZE.axis,
      { align: 'end', fill: '#334155', weight: 400 })));
  } else if (n) {
    wrapped.forEach((ls, i) => {
      if (!tilt) { ls.forEach((t, k) => c.add('tick', t, catAt(i), y1 + 13 + k * 12.5, SIZE.tick, { fill: isBar ? '#334155' : COLOR.muted })); return; }
      const t = bottomCats[i].replace(/\n/g, ' '), w = mWidth(t, SIZE.tick);
      c.add('tick', t, catAt(i) - (w / 2) * 0.82, y1 + 9 + (w / 2) * 0.57, SIZE.tick, { angle: -35 });
    });
  } else if (xAxis) {
    // Prefer the measured x values themselves when they are few and well separated.
    const seen = [...new Set(xs as number[])].sort((a, b) => a - b);
    const label = (t: number) => numberText(t, p.xUnit);
    const roomy = (list: number[]) => list.every((t, i) => i === 0
      || vx(t) - vx(list[i - 1]) > (mWidth(label(t), SIZE.tick) + mWidth(label(list[i - 1]), SIZE.tick)) / 2 + 7);
    let ticks = p.kind === 'line' && seen.length <= 8 && roomy(seen) ? seen : xAxis.ticks;
    while (ticks.length > 2 && !roomy(ticks)) ticks = ticks.filter((_, i) => i % 2 === 0);
    for (const t of ticks) if (t >= xAxis.domain[0] && t <= xAxis.domain[1]) c.add('tick', label(t), vx(t), y1 + 13, SIZE.tick);
  }
  if (lowerTitle) c.add('axis', lowerTitle, (x0 + x1) / 2, y1 + tickH + 9, SIZE.axis);

  if (legendMode === 'right') entries.forEach((e, i) => drawEntry(c, e, x1 + 18, y0 + 8 + i * 18));
  else if (legendMode.startsWith('inside')) {
    const h = entries.length * 18 + 8, w = legendW + 16;
    const lx = legendMode.endsWith('l') ? x0 + 8 : x1 - w - 8;
    const ly = legendMode.includes('-t') ? y0 + 4 : y1 - h - 8;
    c.marks.push(`<rect x="${fmt(lx)}" y="${fmt(ly)}" width="${fmt(w)}" height="${fmt(h)}" rx="8" ry="8" fill="#FFFFFF" stroke="${COLOR.hairline}" stroke-width="0.9"/>`);
    entries.forEach((e, i) => drawEntry(c, e, lx + 8, ly + 13 + i * 18));
  }
  return c.finish(spec, W, y1 + below, pad, { area, horizontal, isBar });
}

// ───────────────────────────── timeline ─────────────────────────────

const PHASE: Record<string, { fill: string; border: string; ink: string; dashed?: boolean }> = {
  prefill: { fill: '#E0E7FF', border: '#818CF8', ink: '#312E81' },
  forward: { fill: '#E0E7FF', border: '#818CF8', ink: '#312E81' },
  decode: { fill: '#D1FAE5', border: '#34D399', ink: '#064E3B' },
  backward: { fill: '#FEF3C7', border: '#FBBF24', ink: '#78350F' },
  comm: { fill: '#E0F2FE', border: '#7DD3FC', ink: '#0C4A6E' },
  bubble: { fill: '#F8FAFC', border: '#CBD5E1', ink: '#64748B', dashed: true },
  custom: { fill: '#F1F5F9', border: '#CBD5E1', ink: '#334155' },
};
const ROLE_PHASE: Partial<Record<SemanticRole, keyof typeof PHASE>> = {
  attention: 'prefill', accent: 'prefill', decoder: 'decode', output: 'decode', encoder: 'comm', memory: 'comm', freeze: 'bubble',
};

function computeTimeline(spec: DiagramSpec, p: PlotOf<'timeline'>): DiagramLayout {
  const c = new Canvas();
  const pad = spec.padding ?? 32;
  const laneOf = (ref: number | string) => (typeof ref === 'number' ? ref : Math.max(0, p.lanes.indexOf(ref)));
  const times = [...p.blocks.flatMap((b) => [b.start, b.end]), ...(p.markers ?? []).map((m) => m.at)];
  const axis = axisFor(times, p.xDomain, false, 'auto', 6);
  if (!p.xDomain) axis.domain = [axis.domain[0], Math.max(...times)];
  axis.ticks = axis.ticks.filter((t) => t <= axis.domain[1] + 1e-9);
  const W = p.width ?? 620;
  const x0 = pad + Math.max(...p.lanes.map((l) => mWidth(l, SIZE.axis))) + 14;
  const x1 = Math.max(x0 + 160, W - pad - 4);
  const tx = scaleOf(axis, x0, x1);
  const at = (t: number) => Math.min(x1, Math.max(x0, tx(t)));

  const paint = (b: (typeof p.blocks)[number]) => {
    const slot = b.label ? ownLookup(p.entitySlots, b.label) : undefined;
    const own =
      sanitizeSvgColor(b.color) ??
      (b.label ? sanitizeSvgColor(ownLookup(p.entityColors, b.label)) : undefined) ??
      (slot !== undefined ? PLOT_PALETTE[slot % PLOT_PALETTE.length] : undefined);
    if (own) return isHex(own) ? { fill: mix(own, '#FFFFFF', 0.82), border: own, ink: inkFrom(own) } : { fill: '#FFFFFF', border: own, ink: COLOR.title };
    if (b.phase) return PHASE[b.phase];
    if (b.role === 'loss') return { fill: '#FFE4E6', border: '#FB7185', ink: '#881337' };
    return PHASE[(b.role && ROLE_PHASE[b.role]) ?? 'custom'];
  };
  const fit = (b: (typeof p.blocks)[number]): { text: string; size: number } | undefined => {
    if (!b.label) return undefined;
    const room = at(b.end) - at(b.start) - 10;
    for (const size of [10.5, 9.5, 8.5]) if (mWidth(b.label, size, true) <= room) return { text: b.label, size };
    return undefined;
  };

  let y = header(c, spec, pad);
  if (p.better) { drawCue(c, p.better, x1, y + 7); y += 20; }
  // A key is only needed when a phase color is not explained by its own block label.
  const phases = [...new Set(p.blocks.flatMap((b) => (b.phase && b.phase !== 'custom' && !fit(b) ? [b.phase] : [])))];
  const keyed = phases.length || (p.legend !== 'none' && p.legend)
    ? [...new Set(p.blocks.flatMap((b) => (b.phase && b.phase !== 'custom' ? [b.phase] : [])))] : [];
  if (keyed.length) {
    const rows = legendRows(keyed.map((name) => ({ name: name[0].toUpperCase() + name.slice(1), color: PHASE[name].border, kind: 'swatch' })), pad, x1);
    for (const r of rows) drawEntry(c, r.e, r.x, y + 8 + r.row * 18);
    y += (rows[rows.length - 1].row + 1) * 18 + 6;
  }
  const marks = (p.markers ?? []).filter((m) => m.at >= axis.domain[0] && m.at <= axis.domain[1]);
  const rowsUsed: Rect[][] = [];
  const markerRow = marks.map((m) => {
    if (!m.label) return -1;
    const w = mWidth(m.label, SIZE.note, true);
    const cx = Math.min(x1 - w / 2, Math.max(x0 + w / 2, tx(m.at)));
    const box = { x: cx - w / 2, y: 0, width: w, height: 1 };
    let row = rowsUsed.findIndex((r) => !r.some((o) => hit(o, box, 5)));
    if (row < 0) row = rowsUsed.push([]) - 1;
    rowsUsed[row].push(box);
    return row;
  });
  y += rowsUsed.length * 15;
  const y0 = y + 4;
  const laneH = p.height ? Math.max(26, (p.height - y0 - pad - 20 - (p.xLabel ? 19 : 0)) / p.lanes.length) : 40;
  const y1 = y0 + laneH * p.lanes.length;
  const h = Math.min(28, laneH * 0.7);

  for (const t of axis.ticks) {
    c.marks.push(line(tx(t), y0, tx(t), y1, PLOT.grid, GRID_W));
    c.add('tick', numberText(t, p.xUnit), tx(t), y1 + 13, SIZE.tick);
  }
  p.lanes.forEach((l, i) => {
    if (i) c.marks.push(line(pad, y0 + laneH * i, x1, y0 + laneH * i, PLOT.grid, GRID_W));
    c.add('tick', l, pad, y0 + laneH * (i + 0.5), SIZE.axis, { align: 'start', fill: '#334155', weight: 500 });
  });
  c.marks.push(line(pad, y1, x1, y1, PLOT.axis, 1));

  marks.forEach((m, i) => {
    const color = sanitizeSvgColor(m.color) ?? COLOR.muted, x = tx(m.at);
    const row = markerRow[i];
    c.marks.push(line(x, row < 0 ? y0 : y0 - 3 - row * 15, x, y1, color, 1.2, dashAttr(m.style)));
    if (m.label) {
      const w = mWidth(m.label, SIZE.note, true);
      c.add('baseline', m.label, Math.min(x1 - w / 2, Math.max(x0 + w / 2, x)), y0 - 11 - row * 15, SIZE.note, { weight: 600, fill: inkFrom(color) });
    }
  });
  const boxes = p.blocks
    .filter((b) => b.end > axis.domain[0] && b.start < axis.domain[1])
    .map((b) => {
      const x = at(b.start) + 1, w = Math.max(2, at(b.end) - at(b.start) - 2), cy = y0 + laneH * (laneOf(b.lane) + 0.5);
      return { b, x, w, y: cy - h / 2 };
    });
  for (const { b, x, w, y: by } of boxes) {
    const q = paint(b), r = Math.min(6, w / 2);
    const dashed = b.dashed ?? ('dashed' in q && q.dashed);
    c.marks.push(`<rect x="${fmt(x)}" y="${fmt(by)}" width="${fmt(w)}" height="${fmt(h)}" rx="${fmt(r)}" ry="${fmt(r)}" fill="${q.fill}" stroke="${q.border}" stroke-width="1"${dashed ? ' stroke-dasharray="4 3"' : ''}/>`);
    if (b.hatched) {
      let d = '';
      for (let k = 7; k < w + h - 4; k += 7) {
        const s = Math.max(2, k - h + 2), e = Math.min(w - 2, k - 2);
        if (e > s) d += `M${fmt(x + s)} ${fmt(by + k - s)}L${fmt(x + e)} ${fmt(by + k - e)}`;
      }
      if (d) c.marks.push(`<path d="${d}" fill="none" stroke="${q.border}" stroke-width="0.8" stroke-opacity="0.45"/>`);
    }
    const t = fit(b);
    if (t) c.settle([c.box('value', t.text, x + w / 2, by + h / 2, t.size, { weight: 600, fill: q.ink })], 0);
  }
  for (const d of p.dependencies ?? []) {
    const la = laneOf(d.fromLane), lb = laneOf(d.toLane);
    const mid = (l: number) => y0 + laneH * (l + 0.5);
    const dir = Math.sign(lb - la);
    const a = { x: at(d.fromTime), y: mid(la) }, b = { x: at(d.toTime), y: mid(lb) };
    const arrow = (x: number, yy: number, ux: number, uy: number) =>
      `<path d="M${fmt(x)} ${fmt(yy)}L${fmt(x - ux * 6 - uy * 3)} ${fmt(yy - uy * 6 + ux * 3)}L${fmt(x - ux * 6 + uy * 3)} ${fmt(yy - uy * 6 - ux * 3)}Z" fill="${COLOR.muted}"/>`;
    const wire = (path: string) => `<path d="${path}" fill="none" stroke="${COLOR.muted}" stroke-width="1.3"${dashAttr(d.style)}/>`;
    const short = (path: string) => `<path d="${path}" fill="none" stroke="${COLOR.muted}" stroke-width="1.3"/>`;
    if (!dir) {
      if (b.x - a.x > 8) c.marks.push(wire(`M${fmt(a.x)} ${fmt(a.y)}H${fmt(b.x - 5)}`) + arrow(b.x, b.y, 1, 0));
    } else if (b.x - a.x >= 22) {
      const m = b.x - 13, r = Math.min(7, m - a.x);
      c.marks.push(wire(`M${fmt(a.x)} ${fmt(a.y)}H${fmt(m - r)}Q${fmt(m)} ${fmt(a.y)} ${fmt(m)} ${fmt(a.y + dir * r)}V${fmt(b.y - dir * 6)}Q${fmt(m)} ${fmt(b.y)} ${fmt(m + 6)} ${fmt(b.y)}H${fmt(b.x - 5)}`) + arrow(b.x, b.y, 1, 0));
    } else {
      // Nearly simultaneous: drop between the facing edges of the two blocks.
      const s = { x: a.x - 5, y: a.y + (dir * h) / 2 }, e = { x: b.x + 5, y: b.y - (dir * h) / 2 };
      const len = Math.hypot(e.x - s.x, e.y - s.y) || 1, ux = (e.x - s.x) / len, uy = (e.y - s.y) / len;
      c.marks.push(short(`M${fmt(s.x)} ${fmt(s.y)}L${fmt(e.x - ux * 5)} ${fmt(e.y - uy * 5)}`) + arrow(e.x, e.y, ux, uy));
    }
  }
  if (p.xLabel) c.add('axis', p.xLabel, (x0 + x1) / 2, y1 + 31, SIZE.axis);
  return c.finish(spec, W, y1 + 20 + (p.xLabel ? 19 : 0), pad, { area: { x: x0, y: y0, width: x1 - x0, height: y1 - y0 }, horizontal: true });
}

// ───────────────────────────── heatmap ─────────────────────────────

function rampColor(ramp: readonly string[], t: number): string {
  const u = Math.min(1, Math.max(0, t)) * (ramp.length - 1);
  const i = Math.min(ramp.length - 2, Math.floor(u));
  return mix(ramp[i], ramp[i + 1], u - i);
}

function computeHeatmap(spec: DiagramSpec, p: PlotOf<'heatmap'>): DiagramLayout {
  const c = new Canvas();
  const pad = spec.padding ?? 32;
  const nr = p.rows.length, nc = p.cols.length;
  const shown = (r: number, k: number) => p.triangle === 'full' || (p.triangle === 'lower' ? k <= r : k >= r);
  const decimals = decimalsOf(p.values.flat().filter((v): v is number => v !== null));
  const cells = p.rows.flatMap((_, r) => p.cols.flatMap((_, k) => {
    if (!shown(r, k)) return [];
    const v = p.values[r][k];
    return [{ r, k, v, text: p.cellLabels?.[r]?.[k] ?? (p.showValues && v !== null ? numberText(v, p.yUnit, p.yFormat, decimals) : '') }];
  }));
  const known = cells.flatMap((q) => (q.v === null ? [] : [q.v]));
  let [lo, hi] = p.valueDomain ?? (known.length ? [Math.min(...known), Math.max(...known)] : [0, 1]);
  if (p.palette === 'diverging' && !p.valueDomain) {
    // White always means zero, so a diverging ramp stays symmetric.
    const m = Math.max(Math.abs(lo), Math.abs(hi)) || 1;
    [lo, hi] = [-m, m];
  }
  if (lo === hi) hi = lo + 1;
  const ramp = RAMPS[p.palette];

  let y = header(c, spec, pad);
  const barTicks = [hi, (lo + hi) / 2, lo].map((v) => compact(Number(v.toPrecision(3))));
  const barW = 16 + 8 + 6 + Math.max(...barTicks.map((t) => mWidth(t, SIZE.tick)));
  const rowW = Math.max(...p.rows.map((t) => mWidth(t, SIZE.tick)));
  const colW = Math.max(...p.cols.map((t) => mWidth(t, SIZE.tick)));
  const textW = Math.max(0, ...cells.map((q) => mWidth(q.text, 10, true)));
  const x0 = pad + rowW + 10;
  let cw = p.width ? (p.width - x0 - pad - barW) / nc : Math.min(58, Math.max(26, 380 / nc, Math.min(colW + 8, 58)));
  cw = Math.max(cw, textW + 8, 14);
  const tilt = colW > cw - 3;
  if (tilt) cw = Math.max(cw, 17);
  const footer = (tilt ? colW * 0.6 + 16 : 20) + (p.xLabel ? 19 : 0);
  if (p.yLabel || p.better || p.colorbarLabel) {
    const right = x0 + cw * nc + barW;
    if (p.yLabel) c.add('axis', p.yLabel, pad, y + 7, SIZE.axis, { align: 'start' });
    if (p.better) drawCue(c, p.better, right, y + 7);
    if (p.better && p.colorbarLabel) y += 18;
    if (p.colorbarLabel) {
      const clash = !p.better && p.yLabel && pad + mWidth(p.yLabel, SIZE.axis) + 14 + mWidth(p.colorbarLabel, SIZE.axis) > right;
      if (clash) y += 16;
      c.add('axis', p.colorbarLabel, Math.max(right, pad + mWidth(p.colorbarLabel, SIZE.axis)), y + 7, SIZE.axis, { align: 'end' });
    }
    y += 20;
  }
  const y0 = y + 2;
  let ch = p.height ? (p.height - y0 - footer - pad) / nr : Math.min(cw, 36);
  ch = Math.max(ch, 14);
  const x1 = x0 + cw * nc, y1 = y0 + ch * nr;
  const rx = Math.min(5, cw / 5, ch / 5);

  const normVal = (v: number): number => {
    if (p.palette === 'diverging' && lo < 0 && hi > 0) {
      return v < 0 ? 0.5 * (1 - v / lo) : 0.5 * (1 + v / hi);
    }
    return (v - lo) / (hi - lo);
  };
  for (const q of cells) {
    const fill = q.v === null ? COLOR.nested : rampColor(ramp, normVal(q.v));
    const pale = p.palette === 'diverging' || q.v === null;
    c.marks.push(`<rect x="${fmt(x0 + q.k * cw + 1)}" y="${fmt(y0 + q.r * ch + 1)}" width="${fmt(cw - 2)}" height="${fmt(ch - 2)}" rx="${fmt(rx)}" ry="${fmt(rx)}" fill="${fill}"${pale ? ` stroke="${COLOR.hairline}" stroke-width="0.6"` : ''}/>`);
    if (!q.text) continue;
    const size = Math.min(10, ch * 0.5);
    c.add('value', q.text, x0 + (q.k + 0.5) * cw, y0 + (q.r + 0.5) * ch, size, { weight: 500, fill: inkOn(fill) });
  }
  p.rows.forEach((t, r) => c.add('tick', t, x0 - 8, y0 + (r + 0.5) * ch, SIZE.tick, { align: 'end', fill: '#334155' }));
  p.cols.forEach((t, k) => {
    const cx = x0 + (k + 0.5) * cw, w = mWidth(t, SIZE.tick);
    if (tilt) c.add('tick', t, cx - (w / 2) * 0.82, y1 + 9 + (w / 2) * 0.57, SIZE.tick, { angle: -35, fill: '#334155' });
    else c.add('tick', t, cx, y1 + 12, SIZE.tick, { fill: '#334155' });
  });
  if (p.xLabel) c.add('axis', p.xLabel, (x0 + x1) / 2, y1 + footer - 10, SIZE.axis);

  // Slim stepped scale: each slice is overpainted by the next, so there are no seams and no gradient defs.
  const bx = x1 + 16, top = y0 + 1, bh = Math.max(60, y1 - y0 - 2), N = 40;
  for (let i = 0; i < N; i++) {
    const sy = top + (bh * i) / N;
    c.marks.push(`<rect x="${fmt(bx)}" y="${fmt(sy)}" width="8" height="${fmt(top + bh - sy)}" fill="${rampColor(ramp, 1 - i / (N - 1))}"/>`);
  }
  c.marks.push(`<rect x="${fmt(bx)}" y="${fmt(top)}" width="8" height="${fmt(bh)}" fill="none" stroke="${COLOR.hairline}" stroke-width="0.8"/>`);
  barTicks.forEach((t, i) => c.add('tick', t, bx + 14, top + 5 + ((bh - 10) * i) / 2, SIZE.tick, { align: 'start' }));
  return c.finish(spec, x1 + barW + pad, Math.max(y1 + footer, top + bh), pad, { area: { x: x0, y: y0, width: x1 - x0, height: y1 - y0 } });
}

export function computeCleanPlot(spec: DiagramSpec): DiagramLayout {
  const raw = spec.plot!;
  // Standalone specs keep entity colors at the root; panels arrive already merged.
  const p = spec.entityColors ? { ...raw, entityColors: { ...spec.entityColors, ...raw.entityColors } } : raw;
  if (p.kind === 'heatmap') return computeHeatmap(spec, p);
  if (p.kind === 'timeline') return computeTimeline(spec, p);
  return computeCartesian(spec, p);
}
