import type { DiagramLayout, DiagramSpec, PlotSpec, SemanticRole } from '../../core/schema';
import { fmt, hasMathSyntax, measureRichLine, ownLookup, renderRichLineSvg, sanitizeSvgColor } from '../../core/math';
import { AXIS_W, BASELINE_GREY, FONT, INK, MISSING_CELL, PLOT_PALETTE, RAMPS, ROLE_WIRE, SIZE, WHISKER_W } from './tokens';

type CorePlot = NonNullable<DiagramLayout['plot']>;
type Label = CorePlot['labels'][number] & { fill?: string; weight?: number; align?: 'start' | 'end' };
type PlotOf<K extends PlotSpec['kind']> = Extract<PlotSpec, { kind: K }>;

export interface NaturePlotData {
  /** Painted in order: marks, then axes, then text. */
  marks: string[];
  labels: Label[];
}

const line = (x1: number, y1: number, x2: number, y2: number, stroke = INK, w = AXIS_W, extra = '') =>
  `<line x1="${fmt(x1)}" y1="${fmt(y1)}" x2="${fmt(x2)}" y2="${fmt(y2)}" stroke="${stroke}" stroke-width="${w}"${extra}/>`;

function niceTicks(lo: number, hi: number, count = 5): { ticks: number[]; step: number } {
  const raw = (hi - lo) / count || 1;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw)!;
  const ticks: number[] = [];
  for (let v = Math.ceil(lo / step - 1e-9) * step; v <= hi + step * 1e-6; v += step) ticks.push(Number(v.toPrecision(12)));
  return { ticks, step };
}

function scale(domain: [number, number], log: boolean, a: number, b: number) {
  const f = log ? Math.log10 : (v: number) => v;
  const [d0, d1] = [f(domain[0]), f(domain[1])];
  return (v: number) => a + ((f(log ? Math.max(v, domain[0]) : v) - d0) / (d1 - d0 || 1)) * (b - a);
}

function domainOf(values: number[], fixed: [number, number] | undefined, log: boolean, zero: boolean) {
  let lo = Math.min(...values), hi = Math.max(...values);
  if (fixed) [lo, hi] = fixed;
  else if (log) { lo = 10 ** Math.floor(Math.log10(lo)); hi = 10 ** Math.ceil(Math.log10(hi)); if (lo === hi) hi *= 10; }
  else {
    if (zero) { lo = Math.min(0, lo); hi = Math.max(0, hi); }
    if (lo === hi) hi = lo + 1;
    const { step } = niceTicks(lo, hi);
    lo = zero && lo === 0 ? 0 : Math.floor(lo / step) * step;
    hi = Math.ceil(hi / step - 1e-9) * step;
  }
  const ticks = log
    ? Array.from({ length: 40 }, (_, i) => 10 ** (i - 20)).filter((v) => v >= lo * 0.999 && v <= hi * 1.001)
    : niceTicks(lo, hi).ticks;
  return { domain: [lo, hi] as [number, number], ticks };
}

const tickText = (v: number, unit = '') => `${Math.abs(v) >= 1000 ? v.toLocaleString('en-US') : Number(v.toPrecision(6))}${unit}`;

function wrapToWidth(text: string, max: number, size: number): string[] {
  return text.split('\n').flatMap((para) => {
    const out: string[] = [];
    let cur = '';
    for (const word of para.split(' ')) {
      const next = cur ? `${cur} ${word}` : word;
      if (cur && !para.includes('$') && measureRichLine(next, size).width > max) { out.push(cur); cur = word; }
      else cur = next;
    }
    return [...out, cur];
  });
}

const textLabel = (kind: Label['kind'], text: string, cx: number, cy: number, size: number, bold = false, angle = 0): Label => {
  const m = measureRichLine(text, size, bold);
  const h = size * 1.1;
  const rad = (angle * Math.PI) / 180;
  const c = Math.abs(Math.cos(rad)), s = Math.abs(Math.sin(rad));
  const [width, height] = !angle ? [m.width, h]
    : Math.abs(angle) === 90 ? [h, m.width]
    : [m.width * c + h * s, m.width * s + h * c];
  return { kind, text, size, bold, angle, ink: 'axis', x: cx - width / 2, y: cy - height / 2, width, height };
};

/** Assembles the layout record shared by every plot kind. */
function plotLayout(
  spec: DiagramSpec, width: number, height: number, marks: string[], labels: Label[],
  core: Partial<CorePlot> & Pick<CorePlot, 'area'>
): DiagramLayout {
  const data: NaturePlotData = { marks, labels };
  return {
    system: 'nature-editorial',
    systemData: { plot: data },
    plot: {
      horizontal: false, isBar: false, series: [], grid: '', axes: '', traces: [], bars: [], symbols: [],
      errors: '', errorStems: '', errorCaps: '', ...core, labels,
    },
    spec, width, height, offsetX: 0, offsetY: 0, headerHeight: 0,
    nodes: [], groups: [], edges: [], nodeMap: new Map(), groupMap: new Map(),
  };
}

// ───────────────────────────── replicate dots ─────────────────────────────

const DOT_R = 2.1;
const DOT_STROKE = 0.65;
/** Clearance that keeps a dot off a whisker drawn at the bar centre. */
const DOT_CLEAR = DOT_R + DOT_STROKE / 2 + WHISKER_W / 2 + 0.3;

/**
 * Deterministic beeswarm: dots are placed in value order at the innermost free offset, alternating
 * sides. Offsets never exceed ±0.30 × bar width; when a column is saturated the least crowded slot wins.
 */
export function swarmOffsets(along: number[], thick: number, avoidCentre: boolean): number[] {
  const limit = Math.min(0.3 * thick, Math.max(0, thick / 2 - DOT_R - DOT_STROKE / 2));
  const inner = avoidCentre && limit >= DOT_CLEAR ? DOT_CLEAR : 0;
  const steps = Math.max(1, Math.ceil((limit - inner) / 0.6));
  const radii = Array.from({ length: steps + 1 }, (_, k) => inner + ((limit - inner) * k) / steps);
  const offsets = new Array<number>(along.length).fill(0);
  const done: number[] = [];
  const order = along.map((_, i) => i).sort((a, b) => along[a] - along[b] || a - b);
  order.forEach((i, n) => {
    const sign = n % 2 ? -1 : 1;
    let best = { x: 0, room: -1 };
    for (const x of radii.flatMap((r) => (r ? [sign * r, -sign * r] : [0]))) {
      const room = Math.min(Infinity, ...done.map((j) => Math.hypot(x - offsets[j], along[i] - along[j])));
      if (room > best.room + 1e-6) best = { x, room };
      if (room >= DOT_R * 2 + DOT_STROKE) break;
    }
    offsets[i] = best.x;
    done.push(i);
  });
  return offsets;
}

// ───────────────────────────── direct curve labels ─────────────────────────────

const DIRECT_SIZE = 8.5;
const DIRECT_GAP = 11.5;

/**
 * Least-squares vertical relaxation (pool adjacent violators): moves labels as little as possible
 * while keeping them `gap` apart and inside [lo, hi]. Order along y is preserved, ties by index.
 */
export function relaxLabels(wanted: number[], gap: number, lo: number, hi: number): number[] {
  const order = wanted.map((_, i) => i).sort((a, b) => wanted[a] - wanted[b] || a - b);
  const pools: Array<{ sum: number; n: number }> = [];
  order.forEach((i, k) => {
    pools.push({ sum: wanted[i] - k * gap, n: 1 });
    for (let q = pools.length - 1; q > 0 && pools[q - 1].sum / pools[q - 1].n > pools[q].sum / pools[q].n; q--) {
      const top = pools.pop()!;
      pools[q - 1] = { sum: pools[q - 1].sum + top.sum, n: pools[q - 1].n + top.n };
    }
  });
  const max = Math.max(lo, hi - (wanted.length - 1) * gap);
  const base = pools.flatMap((q) => new Array<number>(q.n).fill(Math.min(max, Math.max(lo, q.sum / q.n))));
  const out = new Array<number>(wanted.length);
  order.forEach((i, k) => (out[i] = base[k] + k * gap));
  return out;
}

/** True when segment a→b passes through the rectangle (Liang–Barsky clipping). */
function segmentHits(a: { x: number; y: number }, b: { x: number; y: number }, r: { x: number; y: number; width: number; height: number }) {
  let t0 = 0, t1 = 1;
  const dx = b.x - a.x, dy = b.y - a.y;
  for (const [d, q] of [[-dx, a.x - r.x], [dx, r.x + r.width - a.x], [-dy, a.y - r.y], [dy, r.y + r.height - a.y]]) {
    if (d === 0) { if (q < 0) return false; continue; }
    if (d < 0) t0 = Math.max(t0, q / d); else t1 = Math.min(t1, q / d);
  }
  return t0 <= t1;
}

// ───────────────────────────── heatmap ─────────────────────────────

const channels = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));

/** Piecewise-linear RGB interpolation through the ramp, always returned as opaque hex. */
export function rampColor(ramp: readonly string[], t: number): string {
  const u = Math.min(1, Math.max(0, t)) * (ramp.length - 1);
  const i = Math.min(ramp.length - 2, Math.floor(u));
  const a = channels(ramp[i]), b = channels(ramp[i + 1]);
  return `#${a.map((v, k) => Math.round(v + (b[k] - v) * (u - i)).toString(16).padStart(2, '0')).join('').toUpperCase()}`;
}

/** Picks whichever of white / near-black has the higher WCAG contrast on `fill`. */
export function inkOn(fill: string): string {
  const lum = (hex: string) => {
    const [r, g, b] = channels(hex).map((v) => {
      const c = v / 255;
      return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const l = lum(fill);
  return 1.05 / (l + 0.05) > (l + 0.05) / (lum('#111111') + 0.05) ? '#FFFFFF' : '#111111';
}

const box = (x: number, y: number, w: number, h: number, fill: string, extra = '') =>
  `<rect x="${fmt(x)}" y="${fmt(y)}" width="${fmt(w)}" height="${fmt(h)}" fill="${fill}"${extra}/>`;

function computeHeatmap(spec: DiagramSpec, p: PlotOf<'heatmap'>): DiagramLayout {
  const pad = spec.padding ?? 16;
  const nr = p.rows.length, nc = p.cols.length;
  const shown = (r: number, c: number) => p.triangle === 'full' || (p.triangle === 'lower' ? c <= r : c >= r);
  const cellText = (r: number, c: number) => {
    const v = p.values[r][c];
    return p.cellLabels?.[r]?.[c] ?? (p.showValues && !p.cellLabels && v !== null ? String(Number(v.toPrecision(2))) : '');
  };
  const cells = p.rows.flatMap((_, r) => p.cols.flatMap((_, c) => (shown(r, c) ? [{ r, c, v: p.values[r][c], text: cellText(r, c) }] : [])));

  // Colour domain: diverging ramps stay symmetric about zero so white always means "no effect".
  const known = cells.flatMap((k) => (k.v === null ? [] : [k.v]));
  let [lo, hi] = p.valueDomain ?? [Math.min(...known), Math.max(...known)];
  if (!known.length && !p.valueDomain) [lo, hi] = [0, 1];
  if (p.palette === 'diverging' && !p.valueDomain) {
    const m = Math.max(Math.abs(lo), Math.abs(hi)) || 1;
    [lo, hi] = [-m, m];
  }
  if (lo === hi) hi = lo + 1;
  const ramp = RAMPS[p.palette];

  // Colour bar text is measured first because it reserves the right margin.
  const barTicks = [hi, (lo + hi) / 2, lo].map((v) => tickText(Number(v.toPrecision(3))));
  const barTickW = Math.max(...barTicks.map((t) => measureRichLine(t, SIZE.tick).width));
  const barBlock = 14 + 10 + 7 + barTickW + (p.colorbarLabel ? 20 : 0);

  // Cell size: large enough for the longest cell annotation and for legible row labels.
  const MIN_TEXT = 7;
  const annotW = Math.max(0, ...cells.map((k) => measureRichLine(k.text, MIN_TEXT).width));
  const rowW = Math.max(...p.rows.map((t) => measureRichLine(t, SIZE.tick).width));
  const colW = Math.max(...p.cols.map((t) => measureRichLine(t, SIZE.tick).width));
  const sideX = rowW + 7 + (p.yLabel ? 18 : 0);
  let cw = p.width ? (p.width - pad * 2 - sideX - barBlock) / nc : Math.min(34, Math.max(16, 420 / Math.max(nr, nc)));
  cw = Math.max(cw, annotW + 4, 12.5);
  if (!p.width && colW + 6 > cw && colW <= 44) cw = colW + 6;
  const angle = colW <= cw - 4 ? 0 : cw >= 20 ? -35 : -90;
  const rad = (-angle * Math.PI) / 180;
  const textH = SIZE.tick * 1.1;
  const colH = angle ? colW * Math.sin(rad) + textH * Math.cos(rad) + 5 : textH + 5;
  const colReach = angle === -35 ? colW * Math.cos(rad) + 2 : 0;
  const above = p.triangle === 'upper';
  const chrome = pad * 2 + colH + (p.xLabel ? 20 : 0);
  // Cells stay square unless both dimensions were requested for a full (rectangular) matrix.
  let ch = p.height ? (p.height - chrome) / nr : Math.min(cw, 40);
  ch = Math.max(ch, 12.5);
  if (p.triangle !== 'full' || nr === nc) {
    const side = Math.max(Math.min(cw, ch), annotW + 4, angle === -35 ? 20 : angle === 0 ? colW + 4 : 12.5);
    cw = ch = side;
  }

  const x0 = pad + Math.max(sideX, above ? 0 : colReach - cw / 2);
  const mw = cw * nc, mh = ch * nr;
  const x1 = x0 + mw;
  const barH = Math.max(72, Math.min(mh, 170));
  const barLabelH = p.colorbarLabel ? measureRichLine(p.colorbarLabel, SIZE.tick).width : 0;
  const barSpan = Math.max(barH + textH, barLabelH);
  const y0 = pad + Math.max(above ? colH + (p.xLabel ? 20 : 0) : 0, textH / 2);
  const y1 = y0 + mh;
  const marks: string[] = [];
  const labels: Label[] = [];

  for (const k of cells) {
    const x = x0 + k.c * cw, y = y0 + k.r * ch;
    const fill = k.v === null ? MISSING_CELL : rampColor(ramp, (k.v - lo) / (hi - lo));
    marks.push(box(x, y, cw, ch, fill, ' stroke="#FFFFFF" stroke-width="0.5"'));
    if (!k.text) continue;
    const at = Math.min(SIZE.detail, ch * 0.62);
    const size = Math.max(MIN_TEXT, Math.min(at, (at * (cw - 3)) / measureRichLine(k.text, at).width));
    // Asterisks sit at cap height; drop them to the optical centre of the cell.
    const drop = /^[*\s]+$/.test(k.text) ? size * 0.2 : 0;
    labels.push({ ...textLabel('value', k.text, x + cw / 2, y + ch / 2 + drop, Number(size.toFixed(2))), fill: inkOn(fill) });
  }

  p.rows.forEach((t, r) =>
    labels.push({ ...textLabel('tick', t, x0 - 6 - measureRichLine(t, SIZE.tick).width / 2, y0 + (r + 0.5) * ch, SIZE.tick), align: 'end' }));
  p.cols.forEach((t, c) => {
    const w = measureRichLine(t, SIZE.tick).width;
    const cx = x0 + (c + 0.5) * cw;
    const edge = above ? y0 - 4 : y1 + 4;
    if (!angle) { labels.push(textLabel('tick', t, cx, above ? edge - textH / 2 : edge + textH / 2, SIZE.tick)); return; }
    // Below: the text ends under its column. Above: it starts over its column.
    const dir = above ? 1 : -1;
    const sin = Math.sin(rad), cos = Math.cos(rad);
    const nudge = angle === -90 ? 0 : textH / 2;
    labels.push({ ...textLabel('tick', t,
      cx + dir * (w / 2) * cos - dir * nudge * sin,
      edge - dir * (w / 2) * sin - dir * nudge * cos, SIZE.tick, false, angle), align: above ? 'start' : 'end' });
  });
  if (p.yLabel) labels.push(textLabel('axis', p.yLabel, x0 - sideX + 6, (y0 + y1) / 2, SIZE.axis, false, -90));
  if (p.xLabel) labels.push(textLabel('axis', p.xLabel, (x0 + x1) / 2, above ? y0 - colH - 12 : y1 + colH + 12, SIZE.axis));

  // Colour bar: every slice runs to the bottom and is overpainted by the next, so no seams and no gradient defs.
  const overhang = above && angle === -35 ? Math.max(0, colReach - cw / 2) : 0;
  const bx = x1 + 14, bw = 10;
  const by = y0 + Math.max(0, (barSpan - barH - textH) / 2);
  const SLICES = 48, sh = barH / SLICES;
  for (let i = 0; i < SLICES; i++) {
    marks.push(box(bx, by + i * sh, bw, barH - i * sh, rampColor(ramp, 1 - i / (SLICES - 1))));
  }
  barTicks.forEach((t, i) => {
    const y = by + (barH * i) / 2;
    marks.push(line(bx + bw, y, bx + bw + 3.5, y, INK, 0.65));
    labels.push({ ...textLabel('tick', t, bx + bw + 6 + measureRichLine(t, SIZE.tick).width / 2, y, SIZE.tick), align: 'start' });
  });
  if (p.colorbarLabel) labels.push(textLabel('axis', p.colorbarLabel, bx + bw + 6 + barTickW + 11, by + barH / 2, SIZE.tick, false, -90));

  const bottom = Math.max(y1, by + barH + textH / 2, ...labels.map((l) => l.y + l.height));
  // Widths and heights follow the content; labels are the outermost ink on every side.
  const right = Math.max(x1 + overhang, bx + bw + 4, ...labels.map((l) => l.x + l.width));
  const dy = Math.max(0, pad - Math.min(y0, ...labels.map((l) => l.y)));
  if (dy > 0.01) {
    labels.forEach((l) => (l.y += dy));
    marks.splice(0, marks.length, `<g transform="translate(0 ${fmt(dy)})">${marks.join('')}</g>`);
  }
  return plotLayout(spec, Math.ceil(right + pad), Math.ceil(bottom + dy + pad), marks, labels, {
    area: { x: x0, y: y0 + dy, width: mw, height: mh },
  });
}

// ───────────────────────────── timeline ─────────────────────────────

const PHASE_FILL: Record<string, string> = {
  forward: '#A2C9DD', backward: '#F5CECC', comm: '#FCE5CE', bubble: '#F1F2F2', prefill: '#CDD6EB', decode: '#B9DCD2', custom: '#EEEEEE',
};

/** Minimal schedule chart: hairline blocks on lanes above a single time axis. */
function computeTimeline(spec: DiagramSpec, p: PlotOf<'timeline'>): DiagramLayout {
  const pad = spec.padding ?? 16;
  const laneOf = (ref: number | string) => (typeof ref === 'number' ? ref : Math.max(0, p.lanes.indexOf(ref)));
  const W = p.width ?? 520;
  const times = [...p.blocks.flatMap((b) => [b.start, b.end]), ...(p.markers ?? []).map((m) => m.at),
    ...(p.dependencies ?? []).flatMap((d) => [d.fromTime, d.toTime])];
  const { domain, ticks } = domainOf(times, p.xDomain, false, Math.min(...times) >= 0);
  const x0 = pad + Math.max(...p.lanes.map((l) => measureRichLine(l, SIZE.tick).width)) + 8 + (p.yLabel ? 18 : 0);
  const endTick = measureRichLine(tickText(ticks[ticks.length - 1] ?? 0, p.xUnit), SIZE.tick).width / 2;
  const x1 = Math.max(x0 + 160, W - pad - endTick);
  const y0 = pad + (p.markers?.some((m) => m.label) ? 16 : 4);
  const laneH = p.height ? Math.max(20, (p.height - y0 - pad - 24 - (p.xLabel ? 19 : 0)) / p.lanes.length) : 28;
  const y1 = y0 + laneH * p.lanes.length;
  const tx = scale(domain, false, x0, x1);
  const inside = (v: number) => Math.min(x1, Math.max(x0, tx(v)));
  const marks: string[] = [];
  const labels: Label[] = [];

  for (const b of p.blocks) {
    const x = inside(b.start), w = inside(b.end) - x, h = laneH * 0.72;
    if (w <= 0) continue;
    const y = y0 + laneH * (laneOf(b.lane) + 0.5) - h / 2;
    const opaque = b.color && !/^(rgba|hsla)|currentcolor/i.test(b.color) ? b.color : undefined;
    const fill = opaque ?? (b.phase ? PHASE_FILL[b.phase] : b.role ? ROLE_WIRE[b.role] : PHASE_FILL.forward);
    marks.push(box(x, y, w, h, fill, ` stroke="${INK}" stroke-width="0.65"${b.dashed ? ' stroke-dasharray="3 2"' : ''}`));
    if (b.hatched) {
      let d = '';
      for (let c = 5; c < w + h; c += 5) d += `M${fmt(x + Math.max(0, c - h))} ${fmt(y + Math.min(c, h))}L${fmt(x + Math.min(c, w))} ${fmt(y + Math.max(0, c - w))}`;
      marks.push(`<path d="${d}" fill="none" stroke="${INK}" stroke-width="0.4"/>`);
    }
    if (!b.label) continue;
    const size = Math.min(SIZE.detail, (SIZE.detail * (w - 3)) / Math.max(1, measureRichLine(b.label, SIZE.detail).width));
    // A label that cannot be set legibly inside its block is left out rather than spilled over neighbours.
    if (size >= 6.5) {
      const ink = /^#[0-9a-f]{6}$/i.test(fill) ? inkOn(fill) : INK;
      labels.push({ ...textLabel('value', b.label, x + w / 2, y + h / 2, Number(size.toFixed(2))), fill: ink });
    }
  }
  const dashOf = (style: string) => (style === 'dashed' ? ' stroke-dasharray="4 3"' : style === 'dotted' ? ' stroke-dasharray="1.5 3"' : '');
  for (const d of p.dependencies ?? []) {
    const at = (lane: number | string) => y0 + laneH * (laneOf(lane) + 0.5);
    const a = { x: inside(d.fromTime), y: at(d.fromLane) }, b = { x: inside(d.toTime), y: at(d.toLane) };
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    if (len < 1) continue;
    const ux = (b.x - a.x) / len, uy = (b.y - a.y) / len, hx = b.x - ux * 5, hy = b.y - uy * 5;
    marks.push(line(a.x, a.y, hx, hy, INK, AXIS_W, dashOf(d.style)));
    marks.push(`<path d="M${fmt(b.x)} ${fmt(b.y)}L${fmt(hx - uy * 2.2)} ${fmt(hy + ux * 2.2)}L${fmt(hx + uy * 2.2)} ${fmt(hy - ux * 2.2)}Z" fill="${INK}"/>`);
  }
  for (const m of p.markers ?? []) {
    if (m.at < domain[0] || m.at > domain[1]) continue;
    const color = m.color && !/^(rgba|hsla)|currentcolor/i.test(m.color) ? m.color : INK;
    marks.push(line(tx(m.at), y0 - 2, tx(m.at), y1, color, AXIS_W, dashOf(m.style)));
    if (m.label) labels.push({ ...textLabel('baseline', m.label, tx(m.at), y0 - 9, SIZE.detail), fill: color });
  }
  const axes = `M${fmt(x0)} ${fmt(y0)}V${fmt(y1)}H${fmt(x1)}`;
  marks.push(`<path d="${axes}" fill="none" stroke="${INK}" stroke-width="${AXIS_W}" stroke-linecap="square"/>`);
  p.lanes.forEach((l, i) => labels.push(
    textLabel('tick', l, x0 - 6 - measureRichLine(l, SIZE.tick).width / 2, y0 + laneH * (i + 0.5), SIZE.tick)));
  for (const t of ticks) {
    marks.push(line(tx(t), y1, tx(t), y1 + 3.5));
    labels.push(textLabel('tick', tickText(t, p.xUnit), tx(t), y1 + 11, SIZE.tick));
  }
  if (p.xLabel) labels.push(textLabel('axis', p.xLabel, (x0 + x1) / 2, y1 + 27, SIZE.axis));
  if (p.yLabel) labels.push(textLabel('axis', p.yLabel, pad + 6, (y0 + y1) / 2, SIZE.axis, false, -90));
  const right = Math.max(x1, ...labels.map((l) => l.x + l.width));
  return plotLayout(spec, Math.ceil(right + pad), Math.ceil(y1 + 18 + (p.xLabel ? 19 : 0) + pad), marks, labels, {
    area: { x: x0, y: y0, width: x1 - x0, height: y1 - y0 }, horizontal: true, axes,
  });
}

// ───────────────────────────── bar, grouped-bar, line, scatter ─────────────────────────────

interface Mark { series: number; cat: number; value: number; error: number; points: number[]; tip: number; pos: number; thick: number; color: string; label?: string; highlight: boolean }

export function computeNaturePlot(spec: DiagramSpec): DiagramLayout {
  const p = spec.plot!;
  if (p.kind === 'heatmap') return computeHeatmap(spec, p);
  if (p.kind === 'timeline') return computeTimeline(spec, p);
  const isBar = p.kind === 'bar' || p.kind === 'grouped-bar';
  const horizontal = isBar && p.orientation === 'horizontal';
  const names = p.kind === 'bar' ? p.bars.map((b) => b.label) : p.series.map((s) => s.name);
  const categories = p.kind === 'bar' ? p.bars.map((b) => b.label) : p.kind === 'grouped-bar' ? p.categories : [];
  const colorFor = (i: number, name: string, explicitColor?: string, role?: SemanticRole) => {
    const threaded = sanitizeSvgColor(explicitColor) ?? sanitizeSvgColor(ownLookup(p.entityColors, name));
    if (threaded) return threaded;
    const slot = ownLookup(p.entitySlots, name);
    if (slot !== undefined) return PLOT_PALETTE[slot % PLOT_PALETTE.length];
    if (p.kind === 'line' || p.kind === 'scatter' || p.kind === 'grouped-bar') {
      // Multi-series Nature plots always cycle distinct Okabe-Ito / NPG colors so series never collide.
      return PLOT_PALETTE[i % PLOT_PALETTE.length];
    }
    return role && role !== 'neutral' ? ROLE_WIRE[role] : PLOT_PALETTE[i % PLOT_PALETTE.length];
  };
  const anyHighlight = p.kind === 'bar' && p.bars.some((b) => b.highlight);
  const seriesColors = p.kind === 'bar'
    ? p.bars.map((b, i) => {
        const threaded = sanitizeSvgColor(b.color) ?? sanitizeSvgColor(ownLookup(p.entityColors, b.label));
        if (threaded) return threaded;
        const slot = ownLookup(p.entitySlots, b.label);
        if (slot !== undefined) return PLOT_PALETTE[slot % PLOT_PALETTE.length];
        return b.role && b.role !== 'neutral' ? ROLE_WIRE[b.role] : (anyHighlight ? b.highlight : i === 0) ? PLOT_PALETTE[0] : BASELINE_GREY;
      })
    : p.series.map((s, i) => colorFor(i, s.name, s.color, s.role));

  const log = p.yScale === 'log';
  // Non-positive replicates cannot be drawn on a log axis; the enforcer reports them.
  const dotsOf = (list?: number[]) => (list ?? []).filter((v) => !log || v > 0);
  const replicates = p.kind === 'bar' ? p.bars.flatMap((b) => dotsOf(b.points))
    : p.kind === 'grouped-bar' ? p.series.flatMap((s) => (s.points ?? []).flatMap(dotsOf)) : [];
  const hasDots = replicates.length > 0;
  const direct = p.kind === 'line' && Boolean(p.directLabels);
  const directNames = direct ? names.map((n) => n.replace(/\s*\n\s*/g, ' ')) : [];
  const directW = Math.max(0, ...directNames.map((n) => measureRichLine(n, DIRECT_SIZE).width));

  const W = p.width ?? Math.max(300, Math.min(640, isBar ? categories.length * Math.max(64, (p.kind === 'grouped-bar' ? p.series.length : 1) * (hasDots ? 27 : 20) + 28) + 90 : 360));
  const H = p.height ?? (horizontal ? Math.max(220, categories.length * (p.kind === 'grouped-bar' ? p.series.length * 14 + 16 : 30) + 80) : 250);
  const pad = spec.padding ?? 16;
  const labels: Label[] = [];
  const marks: string[] = [];

  // Value and x domains
  const values: number[] = [];
  const catX: Array<number | string> = [];
  if (p.kind === 'bar') for (const b of p.bars) values.push(b.value + (b.error ?? 0), b.value - (b.error ?? 0));
  else if (p.kind === 'grouped-bar') for (const s of p.series) s.values.forEach((v, i) => values.push(v + (s.errors?.[i] ?? 0), v - (s.errors?.[i] ?? 0)));
  else for (const s of p.series) for (const d of s.points) {
    values.push(d.y + (d.error ?? 0), d.y - (d.error ?? 0), ...(d.band ?? []));
    catX.push(d.x);
  }
  if (p.baseline && p.baseline.axis === 'y') values.push(p.baseline.value);
  for (const a of p.annotations ?? []) values.push(a.y);
  values.push(...replicates);
  // An explicit domain is widened to the next tick when a replicate would fall outside the axes.
  let yFixed = p.yDomain;
  if (yFixed && replicates.length) {
    const lo = Math.min(...replicates), hi = Math.max(...replicates);
    const { step } = niceTicks(Math.min(lo, yFixed[0]), Math.max(hi, yFixed[1]));
    yFixed = log
      ? [lo < yFixed[0] ? 10 ** Math.floor(Math.log10(lo)) : yFixed[0], hi > yFixed[1] ? 10 ** Math.ceil(Math.log10(hi)) : yFixed[1]]
      : [lo < yFixed[0] ? Math.floor(lo / step) * step : yFixed[0], hi > yFixed[1] ? Math.ceil(hi / step - 1e-9) * step : yFixed[1]];
  }
  const val = domainOf(values, yFixed, log, isBar && !log);
  const xIsCategory = !isBar && catX.some((v) => typeof v !== 'number');
  const xCats = xIsCategory ? [...new Set(catX.map(String))] : [];
  const xDom = !isBar && !xIsCategory ? domainOf(catX as number[], p.xDomain, p.xScale === 'log', false) : undefined;

  // Legend (frameless; square swatches)
  const legendMode = p.legend ?? 'none';
  const showLegend = legendMode !== 'none' && p.kind !== 'bar' && !direct;
  const itemW = names.map((n) => measureRichLine(n, SIZE.tick).width + 26);
  const legendColumn = legendMode === 'right' || legendMode.startsWith('inside');
  const legendColW = showLegend ? Math.max(0, ...itemW) : 0;
  const legendPos: Array<{ x: number; y: number }> = [];
  let legendH = 0;
  if (showLegend && !legendColumn) {
    let x = 0, y = 0;
    for (const w of itemW) {
      if (x && x + w > W - 50) { x = 0; y += 15; }
      legendPos.push({ x, y });
      x += w + 4;
    }
    legendH = y + 20;
  }

  // Margins
  const unit = p.yUnit ?? '';
  const valueTickW = Math.max(...val.ticks.map((t) => measureRichLine(tickText(t, unit), SIZE.tick).width));
  const catTickW = horizontal ? Math.min(150, Math.max(...categories.map((c) => measureRichLine(c, SIZE.tick).width))) : 0;
  const valueTitle = p.yLabel;
  const catTitle = p.xLabel;
  const leftTitle = horizontal ? catTitle : valueTitle;
  const bottomTitle = horizontal ? valueTitle : catTitle;
  const left = pad + (horizontal ? catTickW : valueTickW) + 9 + (leftTitle ? 18 : 0);
  const right = pad + (legendMode === 'right' && showLegend ? legendColW + 10 : direct ? directW + 10 : 8);
  const areaW = Math.max(120, W - left - right);
  const slot = categories.length ? areaW / categories.length : xCats.length ? areaW / xCats.length : 0;
  const xTickLines = horizontal ? [] : (categories.length ? categories : xCats).map((c) => wrapToWidth(c, slot - 6, SIZE.tick));
  const tickRows = Math.max(1, ...xTickLines.map((l) => l.length));
  const bottom = pad + 8 + tickRows * 13 + (bottomTitle ? 19 : 0);
  let top = pad + legendH + 6 + (p.better ? 13 : 0);
  const areaH = Math.max(100, H - top - bottom, direct ? (names.length - 1) * DIRECT_GAP + 12 : 0);
  const x0 = left, x1 = left + areaW;

  // Significance brackets are stacked first (area-relative) so headroom can be reserved for them.
  const bars: Mark[] = [];
  const band = horizontal ? areaH / Math.max(1, categories.length) : slot;
  if (p.kind === 'bar') {
    const thick = Math.min(band * 0.68, 46);
    p.bars.forEach((b, i) => bars.push({
      series: i, cat: i, value: b.value, error: b.error ?? 0, points: dotsOf(b.points),
      tip: Math.max(b.value + (b.error ?? 0), ...dotsOf(b.points)), pos: band * (i + 0.5), thick,
      color: seriesColors[i], label: b.valueLabel, highlight: Boolean(b.highlight),
    }));
  } else if (p.kind === 'grouped-bar') {
    const n = p.series.length;
    const thick = Math.min((band * 0.76) / n, 34);
    p.series.forEach((s, j) => s.values.forEach((v, i) => bars.push({
      series: j, cat: i, value: v, error: s.errors?.[i] ?? 0, points: dotsOf(s.points?.[i]),
      tip: Math.max(v + (s.errors?.[i] ?? 0), ...dotsOf(s.points?.[i])), pos: band * (i + 0.5) + (j - (n - 1) / 2) * thick,
      thick, color: seriesColors[j], highlight: Boolean(s.highlight),
    })));
  }
  const rel = scale(val.domain, p.yScale === 'log', 0, horizontal ? areaW : areaH);
  const tipOf = (b: Mark) => rel(b.tip) + (b.points.length ? DOT_R + 0.5 : 0) + (p.showValues ? (horizontal ? 36 : 13) : 0);
  const refs = (ref: string): Mark | undefined => {
    const at = ref.lastIndexOf('@');
    if (at > 0) return bars.find((b) => names[b.series] === ref.slice(0, at) && categories[b.cat] === ref.slice(at + 1));
    if (p.kind === 'grouped-bar' && categories.includes(ref)) {
      const own = bars.filter((b) => categories[b.cat] === ref);
      return { ...own[0], pos: own.reduce((s, b) => s + b.pos, 0) / own.length, value: Math.max(...own.map((b) => b.value + b.error)), error: 0, tip: Math.max(...own.map((b) => b.tip)) };
    }
    return bars.find((b) => (p.kind === 'bar' ? categories[b.cat] : names[b.series]) === ref);
  };
  const placed: Array<{ a: number; b: number; h: number; label: string }> = [];
  const wanted = (p.significance ?? [])
    .map((s) => ({ from: refs(s.from), to: refs(s.to), label: s.label }))
    .filter((s): s is { from: Mark; to: Mark; label: string } => Boolean(s.from && s.to))
    .sort((a, b) => Math.abs(a.from.pos - a.to.pos) - Math.abs(b.from.pos - b.to.pos));
  for (const s of wanted) {
    const a = Math.min(s.from.pos, s.to.pos), b = Math.max(s.from.pos, s.to.pos);
    let h = Math.max(...bars.filter((m) => m.pos >= a - 1 && m.pos <= b + 1).map(tipOf), 0) + 8;
    for (const q of placed) if (a <= q.b + 4 && b >= q.a - 4) h = Math.max(h, q.h + 17);
    placed.push({ a, b, h, label: s.label });
  }
  const headroom = Math.max(0, ...placed.map((q) => q.h + 18 - (horizontal ? areaW : areaH)));
  if (!horizontal) top += headroom;
  const y0 = top, y1 = top + areaH;
  const totalW = Math.ceil(Math.max(W, x1 + right) + (horizontal ? headroom : 0));
  const totalH = Math.ceil(y1 + bottom);

  const vy = scale(val.domain, p.yScale === 'log', y1, y0);
  const vx = scale(val.domain, p.yScale === 'log', x0, x1);
  const xx = xDom ? scale(xDom.domain, p.xScale === 'log', x0 + 6, x1 - 6) : undefined;
  const px = (v: number | string) => (xx && typeof v === 'number' ? xx(v) : x0 + slot * (xCats.indexOf(String(v)) + 0.5));
  const base = Math.min(Math.max(0, val.domain[0]), val.domain[1]);
  const coreBars: CorePlot['bars'] = [];
  let errorStems = '';
  const stem = (x: number, ya: number, yb: number, horiz = false) => {
    marks.push(horiz ? line(ya, x, yb, x, INK, WHISKER_W) : line(x, ya, x, yb, INK, WHISKER_W));
    errorStems += `M${fmt(x)} ${fmt(ya)}V${fmt(yb)}`;
  };

  // Bars
  for (const b of bars) {
    const v = p.yScale === 'log' ? vy : undefined;
    let r;
    if (horizontal) {
      const a = vx(p.yScale === 'log' ? val.domain[0] : base), c = vx(b.value);
      const rawW = Math.abs(c - a);
      const zeroStub = rawW < 1.8 && Math.abs(b.value) < 1e-12;
      r = {
        x: zeroStub ? (val.domain[1] <= 0 ? a - 2 : a) : Math.min(a, c),
        y: y0 + b.pos - b.thick / 2,
        width: zeroStub ? 2 : rawW,
        height: b.thick,
      };
    } else {
      const a = v ? y1 : vy(base), c = vy(b.value);
      const rawH = Math.abs(c - a);
      const zeroStub = rawH < 1.8 && Math.abs(b.value) < 1e-12;
      r = {
        x: x0 + b.pos - b.thick / 2,
        y: zeroStub ? (val.domain[1] <= 0 ? a : a - 2) : Math.min(a, c),
        width: b.thick,
        height: zeroStub ? 2 : rawH,
      };
    }
    marks.push(`<rect x="${fmt(r.x)}" y="${fmt(r.y)}" width="${fmt(r.width)}" height="${fmt(r.height)}" fill="${b.color}" fill-opacity="1" stroke="none"/>`);
    coreBars.push({ ...r, index: b.series, highlight: b.highlight, reverse: b.value < 0 });
  }
  for (const b of bars) {
    if (b.error) {
      if (horizontal) stem(y0 + b.pos, vx(b.value - b.error), vx(b.value + b.error), true);
      else stem(x0 + b.pos, vy(b.value - b.error), vy(b.value + b.error));
    }
    if (p.showValues) {
      const text = b.label ?? tickText(b.value, unit);
      const m = measureRichLine(text, SIZE.detail);
      const clear = b.points.length ? DOT_R + 0.5 : 0;
      labels.push(horizontal
        ? textLabel('value', text, vx(b.tip) + clear + m.width / 2 + 4, y0 + b.pos, SIZE.detail)
        : textLabel('value', text, x0 + b.pos, vy(b.tip) - clear - 8, SIZE.detail));
    }
  }
  // Individual replicates sit on top of bars and beside the whiskers
  const symbols: CorePlot['symbols'] = [];
  for (const b of bars) {
    const along = b.points.map((v) => (horizontal ? vx(v) : vy(v)));
    swarmOffsets(along, b.thick, b.error > 0).forEach((off, i) => {
      const [cx, cy] = horizontal ? [along[i], y0 + b.pos + off] : [x0 + b.pos + off, along[i]];
      marks.push(`<circle cx="${fmt(cx)}" cy="${fmt(cy)}" r="${DOT_R}" fill="#FFFFFF" stroke="#111111" stroke-width="${DOT_STROKE}"/>`);
      symbols.push({ x: cx, y: cy, index: b.series, radius: DOT_R, highlight: false });
    });
  }

  // Lines and scatter
  const traces: CorePlot['traces'] = [];
  if (p.kind === 'line' && direct) {
    const curves = p.series.map((s) => s.points.map((d) => ({ x: px(d.x), y: vy(d.y) })));
    const ends = curves.map((c) => c[c.length - 1]);
    const edge = Math.max(...curves.flat().map((q) => q.x));
    const add = (i: number, x: number, y: number) => {
      const w = measureRichLine(directNames[i], DIRECT_SIZE).width;
      const l: Label = {
        ...textLabel('point', directNames[i], x + w / 2, y, DIRECT_SIZE), fill: seriesColors[i], weight: 500, align: 'start',
      };
      labels.push(l);
      return l;
    };
    // A curve that stops early keeps its label at its own tip when that spot is empty.
    const column: number[] = [];
    ends.forEach((e, i) => {
      const w = measureRichLine(directNames[i], DIRECT_SIZE).width;
      const r = { x: e.x + 6, y: e.y - DIRECT_GAP / 2, width: w + 2, height: DIRECT_GAP };
      const clear = e.x < edge - 1 && r.x + r.width < edge && r.y >= y0 && r.y + r.height <= y1
        && curves.every((c) => c.every((q, k) => !k || !segmentHits(c[k - 1], q, r)))
        && !labels.some((o) => r.x < o.x + o.width && r.x + r.width > o.x && r.y < o.y + o.height && r.y + r.height > o.y);
      if (clear) add(i, e.x + 7, e.y);
      else column.push(i);
    });
    const ys = relaxLabels(column.map((i) => ends[i].y), DIRECT_GAP, y0 + DIRECT_GAP / 2, y1 - DIRECT_GAP / 2);
    column.forEach((i, k) => {
      const far = edge - ends[i].x > 1;
      if (far || Math.abs(ys[k] - ends[i].y) > 6) {
        marks.push(line(ends[i].x + (far ? 4 : 3), ends[i].y, edge + 10, ys[k], seriesColors[i], 0.6, far ? ' stroke-dasharray="1.5 2"' : ''));
      }
      add(i, edge + 12, ys[k]);
    });
  }
  if (p.kind === 'line' || p.kind === 'scatter') {
    p.series.forEach((s, i) => {
      const color = seriesColors[i];
      const pts = s.points.map((d) => ({ ...d, sx: px(d.x), sy: vy(d.y) }));
      const bands: string[] = [];
      const banded = pts.filter((d) => d.band);
      if (banded.length > 1) {
        const path = `M${banded.map((d) => `${fmt(d.sx)} ${fmt(vy(d.band![1]))}`).join('L')}L${[...banded].reverse().map((d) => `${fmt(d.sx)} ${fmt(vy(d.band![0]))}`).join('L')}Z`;
        bands.push(path);
        marks.push(`<path d="${path}" fill="${color}" fill-opacity="0.16" stroke="none"/>`);
      }
      const connect = s.connect ?? p.kind === 'line';
      const path = connect ? `M${pts.map((d) => `${fmt(d.sx)} ${fmt(d.sy)}`).join('L')}` : '';
      const dash = s.style === 'dashed' ? ' stroke-dasharray="5 3"' : s.style === 'dotted' ? ' stroke-dasharray="1.5 3"' : '';
      if (path) marks.push(`<path d="${path}" fill="none" stroke="${color}" stroke-width="1.5" stroke-linejoin="round"${dash}/>`);
      traces.push({ index: i, line: path, bands });
      const marker = s.marker ?? (p.kind === 'scatter' ? 'circle' : 'none');
      for (const d of pts) {
        if (d.error) stem(d.sx, vy(d.y - d.error), vy(d.y + d.error));
        const r = d.size ?? (d.highlight ? 4.2 : 3);
        if (marker !== 'none') {
          const poly = (c: number[][]) => `<path d="M${c.map(([x, y]) => `${fmt(d.sx + x * r)} ${fmt(d.sy + y * r)}`).join('L')}Z" fill="${color}"/>`;
          marks.push(marker === 'circle' ? `<circle cx="${fmt(d.sx)}" cy="${fmt(d.sy)}" r="${fmt(r)}" fill="${color}"/>`
            : marker === 'square' ? poly([[-0.9, -0.9], [0.9, -0.9], [0.9, 0.9], [-0.9, 0.9]])
            : marker === 'triangle' ? poly([[0, -1.2], [1.1, 0.8], [-1.1, 0.8]])
            : poly([[0, -1.3], [1.3, 0], [0, 1.3], [-1.3, 0]]));
          symbols.push({ x: d.sx, y: d.sy, index: i, radius: r, highlight: Boolean(d.highlight) });
        }
        if (d.label) {
          const m = measureRichLine(d.label, SIZE.detail);
          const candidates = [[0, -10], [0, 11], [m.width / 2 + 7, 0], [-m.width / 2 - 7, 0], [0, -21], [0, 22]]
            .map(([dx, dy]) => textLabel('point', d.label!, d.sx + dx, d.sy + dy, SIZE.detail));
          labels.push(candidates.find((c) => c.x >= x0 && c.x + c.width <= totalW && !labels.some((o) =>
            c.x < o.x + o.width && c.x + c.width > o.x && c.y < o.y + o.height && c.y + c.height > o.y)) ?? candidates[0]);
        }
      }
    });
  }

  // Baseline
  let reference: CorePlot['reference'];
  if (p.baseline) {
    const vertical = (p.baseline.axis === 'x') !== horizontal;
    const at = horizontal ? (p.baseline.axis === 'y' ? vx(p.baseline.value) : y0) : (p.baseline.axis === 'y' ? vy(p.baseline.value) : px(p.baseline.value));
    const dash = p.baseline.style === 'dotted' ? '1.5 3' : '4 3';
    marks.push(vertical ? line(at, y0, at, y1, INK, AXIS_W, ` stroke-dasharray="${dash}"`) : line(x0, at, x1, at, INK, AXIS_W, ` stroke-dasharray="${dash}"`));
    reference = { path: vertical ? `M${fmt(at)} ${fmt(y0)}V${fmt(y1)}` : `M${fmt(x0)} ${fmt(at)}H${fmt(x1)}`, dash };
    if (p.baseline.label) {
      const m = measureRichLine(p.baseline.label, SIZE.detail);
      labels.push(vertical
        ? textLabel('baseline', p.baseline.label, at + m.width / 2 + 4, y0 + 7, SIZE.detail)
        : textLabel('baseline', p.baseline.label, x1 - m.width / 2, at - 7, SIZE.detail));
    }
  }

  // Significance brackets
  for (const q of placed) {
    if (horizontal) {
      const x = x0 + q.h + 4;
      marks.push(`<path d="M${fmt(x - 3.5)} ${fmt(y0 + q.a)}H${fmt(x)}V${fmt(y0 + q.b)}H${fmt(x - 3.5)}" fill="none" stroke="${INK}" stroke-width="${AXIS_W}"/>`);
      labels.push(textLabel('annotation', q.label, x + 8, y0 + (q.a + q.b) / 2, SIZE.tick, true, -90));
    } else {
      const y = y1 - q.h - 4;
      marks.push(`<path d="M${fmt(x0 + q.a)} ${fmt(y + 3.5)}V${fmt(y)}H${fmt(x0 + q.b)}V${fmt(y + 3.5)}" fill="none" stroke="${INK}" stroke-width="${AXIS_W}"/>`);
      labels.push(textLabel('annotation', q.label, x0 + (q.a + q.b) / 2, y - 6, SIZE.tick, true));
    }
  }

  for (const a of p.annotations ?? []) {
    const ax = isBar ? x0 + band * (categories.indexOf(String(a.x)) + 0.5) : px(a.x);
    labels.push(textLabel('annotation', a.text, ax + (a.dx ?? 0), vy(a.y) + (a.dy ?? -10), SIZE.detail));
  }

  // Upright direction-of-goodness cue (figure-style §3.6; vector arrow for PDF Helvetica safety)
  if (p.better) {
    const cueText = p.better === 'higher' ? 'higher is better' : 'lower is better';
    const cueSize = 7.8;
    const cueW = measureRichLine(cueText, cueSize).width;
    const sigTop = !horizontal && placed.length ? Math.min(...placed.map((q) => y1 - q.h - 18)) : y0 - 7;
    const cueY = Math.max(pad + legendH + 4, Math.min(y0 - 7, sigTop));
    const ax = Math.max(x0 + 4, x1 - cueW - 8);
    const cueInk = '#555555';
    const arrow = p.better === 'higher'
      ? `<path d="M${fmt(ax)} ${fmt(cueY + 2.8)}V${fmt(cueY - 2.6)}M${fmt(ax - 2)} ${fmt(cueY - 0.5)}L${fmt(ax)} ${fmt(cueY - 2.8)}L${fmt(ax + 2)} ${fmt(cueY - 0.5)}" fill="none" stroke="${cueInk}" stroke-width="0.8" stroke-linecap="round" stroke-linejoin="round"/>`
      : `<path d="M${fmt(ax)} ${fmt(cueY - 2.8)}V${fmt(cueY + 2.6)}M${fmt(ax - 2)} ${fmt(cueY + 0.5)}L${fmt(ax)} ${fmt(cueY + 2.8)}L${fmt(ax + 2)} ${fmt(cueY + 0.5)}" fill="none" stroke="${cueInk}" stroke-width="0.8" stroke-linecap="round" stroke-linejoin="round"/>`;
    marks.push(arrow);
    labels.push({ ...textLabel('baseline', cueText, ax + 5 + cueW / 2, cueY, cueSize), fill: cueInk, align: 'start' });
  }

  // Open L axes, outward ticks
  marks.push(`<path d="M${fmt(x0)} ${fmt(y0)}V${fmt(y1)}H${fmt(x1)}" fill="none" stroke="${INK}" stroke-width="${AXIS_W}" stroke-linecap="square"/>`);
  for (const t of val.ticks) {
    const text = tickText(t, unit);
    if (horizontal) {
      marks.push(line(vx(t), y1, vx(t), y1 + 3.5));
      labels.push(textLabel('tick', text, vx(t), y1 + 11, SIZE.tick));
    } else {
      marks.push(line(x0 - 3.5, vy(t), x0, vy(t)));
      labels.push(textLabel('tick', text, x0 - 6 - measureRichLine(text, SIZE.tick).width / 2, vy(t), SIZE.tick));
    }
  }
  if (horizontal) {
    categories.forEach((c, i) => {
      const y = y0 + band * (i + 0.5);
      marks.push(line(x0 - 3.5, y, x0, y));
      labels.push(textLabel('tick', c, x0 - 6 - measureRichLine(c, SIZE.tick).width / 2, y, SIZE.tick));
    });
  } else if (xDom) {
    for (const t of xDom.ticks) {
      const x = xx!(t);
      marks.push(line(x, y1, x, y1 + 3.5));
      labels.push(textLabel('tick', tickText(t, p.xUnit), x, y1 + 11, SIZE.tick));
    }
  } else {
    xTickLines.forEach((rows, i) => {
      const x = x0 + slot * (i + 0.5);
      marks.push(line(x, y1, x, y1 + 3.5));
      rows.forEach((row, k) => labels.push(textLabel('tick', row, x, y1 + 11 + k * 13, SIZE.tick)));
    });
  }
  if (bottomTitle) labels.push(textLabel('axis', bottomTitle, (x0 + x1) / 2, y1 + 14 + tickRows * 13, SIZE.axis));
  if (leftTitle) labels.push(textLabel('axis', leftTitle, pad + 6, (y0 + y1) / 2, SIZE.axis, false, -90));

  // Legend
  if (showLegend) {
    names.forEach((name, i) => {
      let x: number, y: number;
      if (!legendColumn) { x = x0 + 4 + legendPos[i].x; y = pad + 7 + legendPos[i].y; }
      else {
        x = legendMode === 'right' ? x1 + 12 : legendMode.endsWith('l') ? x0 + 8 : x1 - legendColW;
        y = legendMode.startsWith('inside-b') ? y1 - 10 - (names.length - 1 - i) * 14 : y0 + 8 + i * 14;
      }
      marks.push(`<rect x="${fmt(x)}" y="${fmt(y - 4)}" width="8" height="8" fill="${seriesColors[i]}"/>`);
      const m = measureRichLine(name, SIZE.tick);
      labels.push(textLabel('legend', name, x + 13 + m.width / 2, y, SIZE.tick));
    });
  }

  return plotLayout(spec, totalW, totalH, marks, labels, {
    area: { x: x0, y: y0, width: areaW, height: areaH },
    horizontal, isBar, series: names.map((name, i) => ({
      name, role: 'neutral' as SemanticRole, marker: 'none' as const, dash: '', connect: false, highlight: false,
      points: bars.filter((b) => b.series === i).map((b) => ({ x: b.cat, y: b.value, error: b.error })),
    })),
    axes: `M${fmt(x0)} ${fmt(y0)}V${fmt(y1)}H${fmt(x1)}`, traces, bars: coreBars, symbols,
    errors: errorStems, errorStems, ...(reference ? { reference } : {}),
  });
}

export function renderNaturePlot(data: NaturePlotData): string {
  const text = data.labels.map((l) => {
    const cx = l.x + l.width / 2, cy = l.y + l.height / 2;
    const plain = !hasMathSyntax(l.text);
    // Edge-anchored labels stay flush even where real Helvetica advances differ from the estimate.
    const align = l.align === 'start' || (l.align === 'end' && plain) ? l.align : undefined;
    const half = align ? measureRichLine(l.text, l.size, l.bold).width / 2 : 0;
    let svg = renderRichLineSvg(l.text, align === 'end' ? cx + half : cx - half, cy, {
      align: align ? 'left' : 'center', fontSize: l.size, fontFamily: FONT, fontWeight: l.weight ?? (l.bold ? 700 : 400), fill: l.fill ?? INK });
    if (align === 'end') svg = svg.replace('text-anchor="start"', 'text-anchor="end"');
    return l.angle ? `<g transform="rotate(${l.angle} ${fmt(cx)} ${fmt(cy)})">${svg}</g>` : svg;
  });
  return `<g>${data.marks.join('')}${text.join('')}</g>`;
}
