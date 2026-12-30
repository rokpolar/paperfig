import type { DiagramLayout, DiagramSpec, EdgeStyle, PlotSpec, SemanticRole } from './schema';
import type { Point, Rect } from './layout';
import type { ThemeDefinition } from './themes';
import { fmt, measureRichLine, renderRichLineSvg } from './math';

const roles: SemanticRole[] = ['encoder', 'attention', 'decoder', 'loss', 'memory', 'accent', 'input', 'output'];
const markers = ['circle', 'square', 'triangle', 'diamond'] as const;
type Marker = typeof markers[number] | 'none';
type Ink = SemanticRole | 'axis' | 'muted';
type LabelKind = 'title' | 'subtitle' | 'caption' | 'tick' | 'axis' | 'legend' | 'baseline' | 'value' | 'point' | 'annotation';
interface Label extends Rect {
  kind: LabelKind;
  text: string;
  size: number;
  bold: boolean;
  ink: Ink;
  angle: number;
}
interface Series {
  name: string;
  role: SemanticRole;
  marker: Marker;
  dash: string;
  connect: boolean;
  highlight: boolean;
  points: Datum[];
}
interface Datum {
  x: number | string;
  y: number;
  error?: number;
  label?: string;
  size?: number;
  highlight?: boolean;
  band?: [number, number];
}
interface Bar extends Rect {
  index: number;
  highlight: boolean;
  reverse: boolean;
}
interface SymbolMark extends Point {
  index: number;
  radius: number;
  highlight: boolean;
}
interface Trace {
  index: number;
  line: string;
  bands: string[];
}
export interface ComputedPlotLayout {
  area: Rect;
  horizontal: boolean;
  isBar: boolean;
  gridExplicit?: boolean;
  series: Series[];
  labels: Label[];
  grid: string;
  axes: string;
  traces: Trace[];
  bars: Bar[];
  symbols: SymbolMark[];
  errors: string;
  errorStems: string;
  errorCaps: string;
  reference?: { path: string; dash: string };
  legendBox?: Rect;
}

const dash = (style: EdgeStyle) => ({ solid: '', dashed: '7 4', dotted: '1 4' })[style];
type CorePlotSpec = Extract<PlotSpec, { kind: 'bar' | 'grouped-bar' | 'line' | 'scatter' }>;
function normalize(p: CorePlotSpec): Series[] {
  const defaults = (i: number, name: string, role?: SemanticRole, highlight = false): Series => ({
    name, role: role ?? roles[i % roles.length], highlight,
    marker: 'none', dash: '', connect: false, points: [],
  });
  if (p.kind === 'bar') return p.bars.map((b, i) => ({
    ...defaults(i, b.label, b.role, b.highlight),
    points: [{ x: i, y: b.value, error: b.error, label: b.valueLabel }],
  }));
  if (p.kind === 'grouped-bar') return p.series.map((s, i) => ({
    ...defaults(i, s.name, s.role, s.highlight),
    points: s.values.map((y, x) => ({ x, y, error: s.errors?.[x] })),
  }));
  return p.series.map((s, i) => ({
    ...defaults(i, s.name, s.role),
    marker: s.marker ?? markers[i % markers.length],
    dash: s.style ? dash(s.style) : ['', '7 4', '1 4', '8 3 1 3'][i % 4],
    connect: s.connect ?? (p.kind === 'line'),
    points: s.points,
  }));
}

interface Tick { at: number; text: string }
interface Scale { position: (n: number) => number; ticks: Tick[] }

function numericScale(values: number[], domain: [number, number] | undefined, log: boolean,
                      zero: boolean, format: (v: number) => string): Scale {
  const transform = log ? Math.log10 : (x: number) => x;
  let lo = Infinity, hi = -Infinity;
  for (const v of values) {
    lo = Math.min(lo, transform(v));
    hi = Math.max(hi, transform(v));
  }
  if (zero && !log) {
    lo = Math.min(0, lo);
    hi = Math.max(0, hi);
  }
  if (domain) {
    lo = transform(domain[0]);
    hi = transform(domain[1]);
  } else if (lo === hi) {
    const delta = log ? 1 : Math.abs(lo) * 0.1 || 1;
    lo -= delta;
    hi += delta;
  } else if (!zero) {
    const margin = (hi - lo) * (log ? 0 : 0.04);
    lo -= margin;
    hi += margin;
  }
  const rough = (hi - lo) / 6;
  const base = 10 ** Math.floor(Math.log10(rough));
  const step = log ? Math.max(1, Math.ceil(rough / 2)) :
    base * ([1, 2, 2.5, 5, 10].find(n => base * n >= rough) ?? 10);
  if (!domain) {
    lo = Math.floor(lo / step) * step;
    hi = Math.ceil(hi / step) * step;
  }
  const position = (n: number) => (transform(n) - lo) / (hi - lo);
  const ticks: Tick[] = [];
  const first = Math.ceil(lo / step - 1e-9);
  for (let i = 0; i < 16; i++) {
    const v = (first + i) * step;
    if (v > hi + step * 1e-9) break;
    ticks.push({ at: (v - lo) / (hi - lo), text: format(log ? 10 ** v : v) });
  }
  if (ticks.length < 2 && domain) {
    return { position, ticks: domain.map((v, at) => ({ at, text: format(v) })) };
  }
  return { position, ticks };
}

function scales(p: CorePlotSpec, series: Series[], bars: boolean) {
  const points = series.flatMap(s => s.points);
  const categories = p.kind === 'bar' ? p.bars.map(b => b.label) :
    p.kind === 'grouped-bar' ? p.categories :
    points.some(d => typeof d.x === 'string') ? [...new Set(points.map(d => String(d.x)))] : [];
  const xs: number[] = [], ys: number[] = [];
  for (const d of points) {
    if (typeof d.x === 'number') xs.push(d.x);
    ys.push(d.y - (d.error ?? 0), d.y + (d.error ?? 0));
    if (d.band) ys.push(...d.band);
  }
  for (const a of p.annotations ?? []) {
    if (typeof a.x === 'number') xs.push(a.x);
    ys.push(a.y);
  }
  if (p.baseline) (p.baseline.axis === 'x' ? xs : ys).push(p.baseline.value);
  const number = (v: number) => String(Number(v.toPrecision(12)));
  const digits = p.yFormat?.match(/^\.?(\d{1,2})f$/)?.[1];
  const format = (v: number) => (digits ? v.toFixed(+digits) : number(v)) +
    (p.yUnit ?? (p.yFormat === '%' ? '%' : ''));
  const count = categories.length;
  const categoryPosition = (i: number) => (i + 0.5) / count;
  const x: Scale = count ? {
    position: categoryPosition,
    ticks: categories.map((c, i) => ({ at: categoryPosition(i), text: c + (p.xUnit ?? '') })),
  } : numericScale(xs, p.xDomain, p.xScale === 'log', false, v => number(v) + (p.xUnit ?? ''));
  const y = numericScale(ys, p.yDomain, p.yScale === 'log', bars, format);
  const xAt = (v: Datum['x']) => x.position(count && (!bars || typeof v === 'string')
    ? categories.indexOf(String(v)) : Number(v));
  return { x, y, xAt, format, count };
}

// A single layout may be re-painted in a different font by --theme or --readme-dual.
function measure(text = '', size = 11.5, bold = false) {
  const m = measureRichLine(text, size, bold);
  const mono = measureRichLine(text, size, bold, 'mono');
  return { text, size, bold, width: Math.max(m.width, mono.width) + 2, height: m.height };
}
type Metrics = ReturnType<typeof measure>;
const max = (items: number[]) => items.reduce((a, b) => Math.max(a, b), 0);
const clamp = (v: number, low: number, high: number) => Math.max(low, Math.min(high, v));
const xy = (x: number, y: number) => `${fmt(x)} ${fmt(y)}`;
const segment = (x: number, y: number, u: number, v: number) => `M${xy(x, y)}L${xy(u, v)}`;
function label(kind: LabelKind, m: Metrics, cx: number, cy: number, ink: Ink = 'axis', angle = 0): Label {
  const radians = angle * Math.PI / 180;
  const c = Math.abs(Math.cos(radians)), s = Math.abs(Math.sin(radians));
  const width = m.width * c + m.height * s, height = m.height * c + m.width * s;
  return { ...m, kind, ink, angle, x: cx - width / 2, y: cy - height / 2, width, height };
}

export function layoutPlot(spec: DiagramSpec): DiagramLayout {
  const rawPlot = spec.plot!;
  if (rawPlot.kind === 'timeline' || rawPlot.kind === 'heatmap') {
    throw new Error(
      `Plot kind "${rawPlot.kind}" requires an explicit design system (use "system: systems-blueprint" for timeline or "system: nature-editorial" for heatmap).`
    );
  }
  const p: CorePlotSpec = rawPlot;
  const bars = p.kind === 'bar' || p.kind === 'grouped-bar';
  const horizontal = p.kind === 'bar' && p.orientation === 'horizontal';
  const series = normalize(p);
  const { x, y, xAt, format, count } = scales(p, series, bars);
  const labels: Label[] = [];
  const pad = spec.padding;
  const title = measure(spec.title, 17, true), subtitle = measure(spec.subtitle, 12);
  const caption = measure(spec.caption, 11.5);
  const headerHeight = (spec.title ? title.height + 6 : 0) + (spec.subtitle ? subtitle.height + 6 : 0);
  const footer = spec.caption ? caption.height + 16 : 0;
  const bottomName = measure(horizontal ? p.yLabel : p.xLabel, 13, true);
  const leftName = measure(horizontal ? p.xLabel : p.yLabel, 13, true);
  const ticks = (scale: Scale) => scale.ticks.map(t => ({ at: t.at, ...measure(t.text) }));
  const bottom = ticks(horizontal ? y : x), left = ticks(horizontal ? x : y);
  const tickW = max(bottom.map(m => m.width)), tickH = max(bottom.map(m => m.height));
  const sideH = max(left.map(m => m.height));
  const legend = p.legend === 'none' ? [] : series.map(s => measure(s.name, 12, s.highlight));
  const row = max(legend.map(m => m.height)) + 9;
  const across = p.legend === 'top';
  const inside = p.legend.startsWith('inside');
  const keyW = across ? legend.reduce((sum, m) => sum + m.width + 54, 0) :
    max(legend.map(m => m.width)) + 54;
  const keyH = across ? row : row * legend.length;
  const ref = p.baseline;
  const verticalRef = ref && (ref.axis === 'x') !== horizontal;
  const refLabel = measure(ref?.label, 11, true);
  const dataLabels = series.flatMap(s => s.points.map(d => {
    const text = bars && !p.showValues ? '' : d.label ?? (p.showValues ? format(d.y) : '');
    return measure(text, 11.5, !!(s.highlight || d.highlight));
  }));
  const textMetrics = [...dataLabels, ...(p.annotations ?? []).map(a => measure(a.text, 12, true))];
  const widest = max(textMetrics.map(m => m.width)), tallest = max(textMetrics.map(m => m.height));
  const barSpace = bars && p.showValues ? (horizontal ? widest : tallest) + 12 : 0;
  const side = max(left.map(m => m.width)) + 13 + (leftName.text ? leftName.height + 9 : 0);
  const right = (p.legend === 'right' ? keyW + 18 : 0) +
    (ref?.label && !verticalRef ? refLabel.width + 16 : 0);
  const target = p.width ?? 680;
  const step = (ts: Tick[]) => ts.slice(1).reduce((d, t, i) => Math.min(d, t.at - ts[i].at), 1);
  const slant = tickW + 10 > (target - 2 * pad - side - right - tickW) * step(bottom);
  const depth = slant ? (tickH + tickW) / Math.SQRT2 : tickH;
  const overhang = verticalRef && ref?.label ? refLabel.width / 2 : 0;
  const leftMargin = pad + Math.max(side, slant ? depth : tickW / 2, overhang);
  const rightMargin = pad + right + Math.max(slant ? tickH : tickW / 2, overhang, horizontal ? barSpace : 0);
  const topMargin = pad + headerHeight + (across ? keyH + 10 : 0) +
    Math.max(sideH / 2, horizontal ? 0 : barSpace, verticalRef && ref?.label ? refLabel.height + 10 : 0) + 8;
  const bottomMargin = pad + footer + depth + 12 + (bottomName.text ? bottomName.height + 8 : 0);
  const groupSize = p.kind === 'grouped-bar' ? series.length : 1;
  const minWidth = Math.max(220, bottomName.width, widest + 16, inside ? keyW + 32 : 0,
    (slant ? tickH * 1.5 + 5 : tickW + 10) / step(bottom),
    bars && !horizontal ? count * groupSize * Math.max(14, p.showValues ? widest + 8 : 0) : 0);
  const width = Math.ceil(Math.max(target, leftMargin + minWidth + rightMargin,
    2 * pad + Math.max(title.width, subtitle.width, caption.width, across ? keyW : 0)));
  const minHeight = Math.max(150, leftName.width, tallest + 16, (sideH + 9) / step(left),
    across ? 0 : keyH + 32);
  const height = Math.ceil(Math.max(p.height ?? 400, topMargin + bottomMargin + minHeight));
  const L = leftMargin, R = width - rightMargin, T = topMargin, B = height - bottomMargin;
  const area = { x: L, y: T, width: R - L, height: B - T };
  const plot: ComputedPlotLayout = {
    area,
    horizontal,
    isBar: bars,
    gridExplicit: p.grid,
    series,
    labels,
    axes: '',
    grid: '',
    bars: [],
    symbols: [],
    traces: [],
    errors: '',
    errorStems: '',
    errorCaps: '',
  };
  if (spec.title) labels.push(label('title', title, width / 2, pad + title.height / 2));
  if (spec.subtitle) labels.push(label('subtitle', subtitle, width / 2,
    pad + headerHeight - 6 - subtitle.height / 2, 'muted'));
  if (spec.caption) labels.push(label('caption', caption, width / 2, height - pad - caption.height / 2, 'muted'));
  if (bottomName.text) labels.push(label('axis', bottomName, (L + R) / 2, B + depth + 20 + bottomName.height / 2));
  if (leftName.text) labels.push(label('axis', leftName, L - side + leftName.height / 2, (T + B) / 2, 'axis', -90));

  const drawGrid = p.grid ?? true;
  plot.axes = `M${xy(L,T)}V${fmt(B)}H${fmt(R)}`;
  for (const m of bottom) {
    const u = L + area.width * m.at;
    if (drawGrid && (horizontal || !count) && m.at > 0) plot.grid += segment(u, T, u, B);
    plot.axes += segment(u, B, u, B + 4);
    const shift = slant ? m.width / Math.SQRT2 / 2 : 0;
    labels.push(label('tick', m, u - shift, B + 10 + shift + m.height / (slant ? 2 * Math.SQRT2 : 2), 'muted', slant ? -45 : 0));
  }
  for (const m of left) {
    const v = horizontal ? T + area.height * m.at : B - area.height * m.at;
    if (drawGrid && !horizontal && m.at > 0) plot.grid += segment(L, v, R, v);
    plot.axes += segment(L - 4, v, L, v);
    labels.push(label('tick', m, L - 10 - m.width / 2, v, 'muted'));
  }

  const obstacles: Rect[] = [];
  if (legend.length) {
    let u = across ? (width - keyW) / 2 : p.legend === 'right' ? width - pad - keyW :
      p.legend.endsWith('l') ? L + 8 : R - keyW - 8;
    const v = across ? pad + headerHeight + 4 : p.legend.endsWith('br') || p.legend.endsWith('bl') ?
      B - keyH - 10 : T + 10;
    if (inside) {
      plot.legendBox = { x: u, y: v - 4, width: keyW, height: keyH + 8 };
      obstacles.push(plot.legendBox);
    }
    legend.forEach((m, i) => {
      labels.push(label('legend', m, u + 40 + m.width / 2, v + row * (across ? 0.5 : i + 0.5)));
      if (across) u += m.width + 54;
    });
  }

  // Logical x is the category axis, even when the bars run horizontally.
  const X = (v: Datum['x']) => horizontal ? T + area.height * xAt(v) : L + area.width * xAt(v);
  const Y = (v: number) => horizontal ? L + area.width * y.position(v) : B - area.height * y.position(v);
  if (ref) {
    const pos = ref.axis === 'x' ? X(ref.value) : Y(ref.value);
    if (verticalRef ? pos >= L && pos <= R : pos >= T && pos <= B) {
      plot.reference = { path: verticalRef ? segment(pos,T,pos,B) : segment(L,pos,R,pos), dash: dash(ref.style) };
      if (ref.label) {
        const tag = verticalRef ? label('baseline', refLabel, pos, T - 7 - refLabel.height / 2)
          : label('baseline', refLabel, R + 8 + refLabel.width / 2, pos);
        labels.push(tag);
        obstacles.push(tag);
      }
    }
  }
  const pending: LabelRequest[] = [];
  const origin = p.yScale === 'log' ? (horizontal ? L : B) :
    clamp(Y(0), horizontal ? L : T, horizontal ? R : B);
  const slot = (horizontal ? area.height : area.width) / (count || 1);
  const stride = Math.min(slot * 0.76 / groupSize, 62);
  const thickness = stride * (groupSize === 1 ? 0.8 : 0.89);
  let datum = 0;
  series.forEach((s, index) => {
    if (!bars) {
      plot.traces.push(trace(s, index, X, Y));
      if (s.connect && s.points.length > 1) {
        for (let k = 0; k < s.points.length - 1; k++) {
          const x1 = X(s.points[k].x), y1 = Y(s.points[k].y);
          const x2 = X(s.points[k + 1].x), y2 = Y(s.points[k + 1].y);
          for (const t of [0.25, 0.5, 0.75]) {
            const mx = x1 + (x2 - x1) * t, my = y1 + (y2 - y1) * t;
            obstacles.push({ x: mx - 4, y: my - 4, width: 8, height: 8 });
          }
        }
      }
    }
    for (const d of s.points) {
      const m = dataLabels[datum++];
      const u = X(d.x) + (groupSize > 1 ? (index - (groupSize - 1) / 2) * stride : 0);
      const v = Y(d.y), r = d.size ?? 4.2;
      const highlight = !!(s.highlight || d.highlight);
      const reverse = d.y < 0;
      const px = horizontal ? v : u, py = horizontal ? u : v;
      const visible = px >= L - 1e-6 && px <= R + 1e-6 && py >= T - 1e-6 && py <= B + 1e-6;
      if (bars) {
        const start = Math.min(origin, v), length = Math.abs(v - origin);
        const edge = u - thickness / 2;
        const rect = horizontal ? { x: start, y: edge, width: length, height: thickness }
          : { x: edge, y: start, width: thickness, height: length };
        plot.bars.push({ ...rect, index, reverse, highlight });
        obstacles.push(rect);
      } else if (visible) {
        plot.symbols.push({ x: px, y: py, radius: r, index, highlight });
        obstacles.push({ x: px - r, y: py - r, width: 2 * r, height: 2 * r });
      }
      if (d.error) {
        const low = Y(d.y - d.error), high = Y(d.y + d.error);
        const cap = bars ? Math.min(5, thickness * 0.32) : 4;
        const line = (a: number, b: number, c: number, e: number) =>
          horizontal ? segment(b,a,e,c) : segment(a,b,c,e);
        const stemSeg = line(u, low, u, high);
        const capSeg = line(u - cap, low, u + cap, low) + line(u - cap, high, u + cap, high);
        plot.errorStems += stemSeg;
        plot.errorCaps += capSeg;
        plot.errors += stemSeg + capSeg;
        const start = Math.min(low, high), length = Math.abs(high - low);
        obstacles.push(horizontal ? { x: start, y: u-cap, width: length, height: cap*2 }
          : { x: u-cap, y: start, width: cap*2, height: length });
      }
      if (visible && m.text) {
        const end = Y(d.y + (reverse ? -1 : 1) * (d.error ?? 0));
        pending.push({
          m, kind: bars || !d.label ? 'value' : 'point', ink: 'axis',
          x: horizontal ? end : u, y: horizontal ? u : end,
          gap: bars ? 5 : r + 4, direction: bars ? (horizontal ? (reverse ? 3 : 1) : (reverse ? 2 : 0)) : 0,
        });
      }
    }
  });
  for (const a of p.annotations ?? []) {
    pending.push({
      m: measure(a.text, 12, true), kind: 'annotation', ink: a.role ?? 'axis',
      x: (horizontal ? Y(a.y) : X(a.x)) + (a.dx ?? 0),
      y: (horizontal ? X(a.x) : Y(a.y)) + (a.dy ?? 0),
      gap: 6, direction: 0,
    });
  }
  const bounds = { ...area, y: T - (horizontal ? 0 : barSpace),
    width: area.width + (horizontal ? barSpace : 0), height: area.height + (horizontal ? 0 : barSpace) };
  for (const request of pending) {
    const placed = placeLabel(request, bounds, obstacles);
    labels.push(placed);
    obstacles.push(placed);
  }
  return { spec, width, height, headerHeight, offsetX: 0, offsetY: 0, plot,
    nodes: [], groups: [], edges: [], nodeMap: new Map(), groupMap: new Map() };
}

function trace(s: Series, index: number, X: (n: Datum['x']) => number, Y: (n: number) => number): Trace {
  const line = s.connect ? s.points.map((d, i) => (i ? 'L' : 'M') + xy(X(d.x), Y(d.y))).join('') : '';
  const bands: string[] = [];
  let upper: string[] = [], lower: string[] = [];
  function flush() {
    if (upper.length > 1) bands.push('M' + upper.concat(lower.reverse()).join('L') + 'Z');
    upper = [];
    lower = [];
  }
  for (const d of s.points) {
    if (!d.band) flush();
    else {
      upper.push(xy(X(d.x), Y(d.band[1])));
      lower.push(xy(X(d.x), Y(d.band[0])));
    }
  }
  flush();
  return { line, bands, index };
}

interface LabelRequest extends Point {
  kind: LabelKind;
  m: Metrics;
  ink: Ink;
  gap: number;
  direction: number;
}
const compass = [[0,-1], [1,0], [0,1], [-1,0], [1,-1], [-1,-1], [1,1], [-1,1]];
function placeLabel(q: LabelRequest, bounds: Rect, obstacles: Rect[]): Label {
  const { m, kind, ink } = q;
  const w = m.width / 2, h = m.height / 2;
  const directions = [compass[q.direction], ...compass.filter((_, i) => i !== q.direction)];
  if (kind === 'annotation') directions.unshift([0,0]);
  let fallback: Label | undefined;
  for (const extra of [0, 12, 24, 40, 64]) {
    for (const [dx, dy] of directions) {
      const x = clamp(q.x + dx * (w + q.gap + extra), bounds.x + w + 3, bounds.x + bounds.width - w - 3);
      const y = clamp(q.y + dy * (h + q.gap + extra), bounds.y + h + 3, bounds.y + bounds.height - h - 3);
      const candidate = label(kind, m, x, y, ink);
      fallback ??= candidate;
      if (!obstacles.some(o => x + w + 2 > o.x && x - w - 2 < o.x + o.width &&
        y + h + 2 > o.y && y - h - 2 < o.y + o.height)) return candidate;
    }
  }
  return fallback!;
}

function color(t: ThemeDefinition, ink: Ink) {
  return ink === 'axis' ? t.titleColor : ink === 'muted' ? t.subtitleColor : t.roles[ink].stroke;
}

function seriesInk(t: ThemeDefinition, s: Series, index: number): string {
  const pal = t.plot?.palette;
  if (pal && pal.length > 0) {
    return pal[index % pal.length];
  }
  return color(t, s.role);
}

function textSvg(l: Label, t: ThemeDefinition) {
  const x = l.x + l.width / 2, y = l.y + l.height / 2;
  const effectiveInk: Ink = l.kind === 'tick' && t.plot?.crispTicks ? 'axis' : l.ink;
  const text = renderRichLineSvg(l.text, x, y, {
    fontFamily: t.fontFamily, fontSize: l.size, fontWeight: l.bold ? 700 : 400, fill: color(t, effectiveInk),
  });
  return l.angle ? `<g transform="rotate(${l.angle} ${xy(x,y)})">${text}</g>` : text;
}

const frameLabel = (l: Label) => l.kind === 'title' || l.kind === 'subtitle' || l.kind === 'caption';
export function renderPlotFrameTextSvg(plot: ComputedPlotLayout, t: ThemeDefinition) {
  return plot.labels.filter(frameLabel).map(l => textSvg(l, t)).join('');
}

function rect({ x, y, width, height }: Rect) {
  return `x="${fmt(x)}" y="${fmt(y)}" width="${fmt(width)}" height="${fmt(height)}"`;
}
function stroke(path: string, ink: string, width: number, pattern = '', opacity = 1) {
  if (!path) return '';
  const style = pattern ? ` stroke-dasharray="${pattern}"` : '';
  return `<path d="${path}" fill="none" stroke="${ink}" stroke-width="${width}" stroke-opacity="${opacity}" stroke-linejoin="round" stroke-linecap="round"${style}/>`;
}

function symbolSvg(s: Series, t: ThemeDefinition, { x, y, radius: r, highlight, index }: SymbolMark) {
  if (s.marker === 'none') return '';
  const ink = seriesInk(t, s, index);
  const hollow = Boolean(t.plot?.hollowAltMarkers && index % 2 === 1);
  const paint = hollow
    ? `fill="${t.background}" stroke="${ink}" stroke-width="1.55"`
    : `fill="${ink}" stroke="${t.background}" stroke-width="1.1"`;
  const halo = highlight ? `<circle cx="${fmt(x)}" cy="${fmt(y)}" r="${fmt(r+2)}" stroke="${ink}" fill="none" stroke-width="1.6"/>` : '';
  if (s.marker === 'circle') return halo + `<circle cx="${fmt(x)}" cy="${fmt(y)}" r="${fmt(r)}" ${paint}/>`;
  if (s.marker === 'square') return halo + `<rect ${rect({ x: x-r, y: y-r, width: r*2, height: r*2 })} ${paint}/>`;
  const d = s.marker === 'diamond'
    ? `M${xy(x,y-r*1.25)}L${xy(x+r*1.15,y)}L${xy(x,y+r*1.25)}L${xy(x-r*1.15,y)}Z`
    : `M${xy(x,y-r*1.25)}L${xy(x+r*1.15,y+r)}L${xy(x-r*1.15,y+r)}Z`;
  return halo + `<path d="${d}" ${paint}/>`;
}

const PLOT_HATCH_KINDS = ['solid', 'diag', 'diag-rev', 'cross', 'dots'] as const;
function plotHatchId(t: ThemeDefinition, prefix: string, kind: typeof PLOT_HATCH_KINDS[number]): string {
  return `${svgIdPrefix(prefix)}pf-${t.id}-phatch-${kind}`;
}

function buildPlotHatchDefs(t: ThemeDefinition, prefix: string): string {
  if (!t.plot?.barHatched) return '';
  const ink = t.titleColor;
  return (
    `<pattern id="${plotHatchId(t, prefix, 'diag')}" width="6" height="6" patternUnits="userSpaceOnUse">` +
    `<path d="M -1 6 L 6 -1 M 0 7 L 7 0" fill="none" stroke="${ink}" stroke-opacity="0.42" stroke-width="0.9"/>` +
    `</pattern>` +
    `<pattern id="${plotHatchId(t, prefix, 'diag-rev')}" width="6" height="6" patternUnits="userSpaceOnUse">` +
    `<path d="M 0 -1 L 7 6 M -1 0 L 6 7" fill="none" stroke="${ink}" stroke-opacity="0.42" stroke-width="0.9"/>` +
    `</pattern>` +
    `<pattern id="${plotHatchId(t, prefix, 'cross')}" width="6" height="6" patternUnits="userSpaceOnUse">` +
    `<path d="M 0 6 L 6 0 M 0 0 L 6 6" fill="none" stroke="${ink}" stroke-opacity="0.36" stroke-width="0.8"/>` +
    `</pattern>` +
    `<pattern id="${plotHatchId(t, prefix, 'dots')}" width="5" height="5" patternUnits="userSpaceOnUse">` +
    `<circle cx="2.5" cy="2.5" r="0.9" fill="${ink}" fill-opacity="0.45"/>` +
    `</pattern>`
  );
}

function barSvg(b: Bar, s: Series, t: ThemeDefinition, horizontal: boolean, idPrefix = '') {
  const cfg = t.plot;
  const sharp = cfg?.barRadius === 0 || t.id === 'ieee' || t.id === 'minimal-mono' || t.id === 'nature' || t.id === 'neurips';
  const ink = seriesInk(t, s, b.index);
  const hatched = Boolean(cfg?.barHatched);
  const baseOpacity = hatched
    ? [0.24, 0.34, 0.28, 0.44][b.index % 4]
    : cfg?.barOpacity ?? (b.highlight ? 0.93 : 0.78);
  const strokeMode = cfg?.barStroke ?? 'match';
  const strokeColor =
    strokeMode === 'none'
      ? 'none'
      : b.highlight
        ? t.titleColor
        : strokeMode === 'ink'
          ? t.titleColor
          : ink;
  const strokeWidth =
    strokeMode === 'none'
      ? 0
      : b.highlight
        ? 1.7
        : strokeMode === 'ink'
          ? 0.9
          : 1;
  const paint = `fill="${ink}" fill-opacity="${baseOpacity}"${strokeWidth > 0 ? ` stroke="${strokeColor}" stroke-width="${strokeWidth}"` : ' stroke="none"'}`;
  if (sharp) {
    const hatchKind = hatched ? PLOT_HATCH_KINDS[b.index % PLOT_HATCH_KINDS.length] : 'solid';
    const hatchOverlay =
      hatched && hatchKind !== 'solid'
        ? `<rect ${rect(b)} fill="url(#${plotHatchId(t, idPrefix, hatchKind)})" stroke="none"/>`
        : '';
    const borderRect =
      hatched && strokeWidth > 0
        ? `<rect ${rect(b)} fill="none" stroke="${strokeColor}" stroke-width="${strokeWidth}"/>`
        : '';
    if (hatched) {
      return `<rect ${rect(b)} fill="${ink}" fill-opacity="${baseOpacity}" stroke="none"/>${hatchOverlay}${borderRect}`;
    }
    return `<rect ${rect(b)} ${paint}/>`;
  }
  const w = horizontal ? b.height : b.width, h = horizontal ? b.width : b.height;
  const r = Math.min(cfg?.barRadius ?? 3.5, w / 4, h / 2);
  const local = (u: number, v: number) => {
    const length = b.reverse ? h - v : v;
    return horizontal ? xy(b.x + length, b.y + u) : xy(b.x + u, b.y + h - length);
  };
  const d = `M${local(0,0)}L${local(0,h-r)}Q${local(0,h)} ${local(r,h)}L${local(w-r,h)}Q${local(w,h)} ${local(w,h-r)}L${local(w,0)}Z`;
  return `<path d="${d}" ${paint}/>`;
}

export function svgIdPrefix(prefix = '') {
  return prefix ? prefix.replace(/[^a-zA-Z0-9_-]/g, ch => '_' + ch.charCodeAt(0).toString(16) + '_') + '-' : '';
}

/** Absolute canvas coordinates. The composer supplies its own frame, title and caption. */
export function renderPlotBodySvg(plot: ComputedPlotLayout, t: ThemeDefinition, idPrefix = ''): string {
  const { area, labels, series, horizontal, reference, legendBox } = plot;
  const cfg = t.plot;
  const clip = `${svgIdPrefix(idPrefix)}pf-${t.id}-plot-clip`;
  const hatchDefs = plot.bars.length ? buildPlotHatchDefs(t, idPrefix) : '';
  const showGrid =
    plot.gridExplicit !== undefined
      ? plot.gridExplicit
      : cfg?.defaultGrid ?? true;
  const gridStyle = cfg?.gridStyle ?? 'solid';
  const gridMarkup =
    showGrid && gridStyle !== 'none'
      ? stroke(
          plot.grid,
          t.titleColor,
          gridStyle === 'dashed' ? 0.65 : 0.85,
          gridStyle === 'dashed' ? '2.5 2.5' : '',
          gridStyle === 'dashed' ? 0.28 : 0.14
        )
      : '';
  const out = [
    `<defs><clipPath id="${clip}"><rect ${rect(area)}/></clipPath>${hatchDefs}</defs>`,
    gridMarkup,
    `<g clip-path="url(#${clip})">`,
  ];
  for (const trace of plot.traces) {
    for (const band of trace.bands)
      out.push(`<path d="${band}" fill="${seriesInk(t, series[trace.index], trace.index)}" fill-opacity="0.16"/>`);
  }
  for (const b of plot.bars) out.push(barSvg(b, series[b.index], t, horizontal, idPrefix));
  for (const trace of plot.traces) {
    const s = series[trace.index];
    const effectiveDash = cfg?.solidLines ? '' : s.dash;
    out.push(stroke(trace.line, seriesInk(t, s, trace.index), cfg?.lineWidth ?? 2.1, effectiveDash));
  }
  if (reference) out.push(stroke(reference.path, t.titleColor, 1.2, reference.dash, 0.82));
  const errPath = cfg?.errorCap === 0 ? plot.errorStems : plot.errors;
  const axisW = cfg?.axisWidth ?? 1.05;
  const extraFrame =
    cfg?.boxedAxes && !plot.isBar
      ? `M${xy(area.x, area.y)}H${fmt(area.x + area.width)}V${fmt(area.y + area.height)}`
      : '';
  out.push(
    stroke(errPath, t.titleColor, cfg?.errorWidth ?? 1.2),
    '</g>',
    stroke(plot.axes + extraFrame, t.titleColor, axisW)
  );
  for (const m of plot.symbols) out.push(symbolSvg(series[m.index], t, m));
  if (legendBox) {
    const legendRx = t.borderRadius === 0 ? 0 : 3;
    const legendStroke = cfg?.framelessLegend
      ? 'stroke="none"'
      : `stroke="${t.titleColor}" stroke-opacity="${t.borderRadius === 0 ? '0.45' : '0.2'}" stroke-width="0.85"`;
    out.push(`<rect ${rect(legendBox)} rx="${legendRx}" fill="${t.background}" fill-opacity="0.94" ${legendStroke}/>`);
  }
  let i = 0;
  for (const l of labels) {
    if (frameLabel(l)) continue;
    if (l.kind === 'legend') {
      const s = series[i];
      const x = l.x - 20, y = l.y + l.height / 2;
      if (plot.bars.length) {
        out.push(barSvg({ index: i, x: x-8, y: y-5, width: 16, height: 10, highlight: s.highlight, reverse: false }, s, t, false, idPrefix));
      } else {
        const effectiveDash = cfg?.solidLines ? '' : s.dash;
        if (s.connect) out.push(stroke(segment(x-12,y,x+12,y), seriesInk(t, s, i), cfg?.lineWidth ?? 2.0, effectiveDash));
        out.push(symbolSvg(s, t, { index: i, x, y, radius: 4.0, highlight: false }));
      }
      i++;
    }
    out.push(textSvg(l, t));
  }
  return out.join('');
}
