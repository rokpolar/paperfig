/** Seaborn / Matplotlib style plot engine: darkgrid by default, despined white when grid is false. */
import { fmt, measureRichLine, ownLookup, renderRichLineSvg, sanitizeSvgColor } from '../../core/math';
import type { PlotSpec, SemanticRole } from '../../core/schema';
import { FONT, PLOT_PALETTE, TEXT, safeColor } from './tokens';

const AXIS_INK = '#262626';
const TICK = 11;
const roleColor: Partial<Record<SemanticRole, string>> = {
  encoder: '#4C72B0', attention: '#DD8452', decoder: '#55A868', loss: '#C44E52',
  memory: '#8172B3', accent: '#1B9E77', output: '#E6AB02', input: '#8C8C8C', neutral: '#8C8C8C', freeze: '#BBBBBB',
};

const text = (s: string, x: number, y: number, size = TICK, align: 'left' | 'center' = 'center', weight = 400, fill = TEXT) =>
  s.split('\n').map((l, i) => renderRichLineSvg(l, x, y + i * size * 1.25, { fontSize: size, fontFamily: FONT, fontWeight: weight, fill, align })).join('');
const width = (s: string, size = TICK) => Math.max(...s.split('\n').map((l) => measureRichLine(l, size).width));

interface Scale { map: (v: number) => number; ticks: number[]; min: number; max: number }

function makeScale(values: number[], log: boolean, domain: [number, number] | undefined, r0: number, r1: number, zero: boolean, headroom = 0.08): Scale {
  let lo = domain?.[0] ?? Math.min(...values);
  let hi = domain?.[1] ?? Math.max(...values);
  let ticks: number[] = [];
  if (log) {
    if (!domain) {
      lo = 10 ** Math.floor(Math.log10(lo));
      hi = 10 ** Math.ceil(Math.log10(hi));
      if (lo === hi) hi = lo * 10;
    }
    const [a, b] = [Math.log10(lo), Math.log10(hi)];
    for (let e = Math.ceil(a - 1e-9); e <= b + 1e-9; e++) ticks.push(10 ** e);
    if (ticks.length < 2) ticks = [lo, hi];
    return { map: (v) => r0 + ((Math.log10(Math.max(v, lo)) - a) / (b - a)) * (r1 - r0), ticks, min: lo, max: hi };
  }
  if (!domain) {
    if (zero) {
      lo = Math.min(0, lo);
      hi = Math.max(0, hi);
    }
    if (lo === hi) hi = lo + 1;
    const pad = (hi - lo) * headroom;
    if (!zero || lo < 0) lo -= pad;
    if (!zero || hi > 0) hi += pad;
  }
  const raw = (hi - lo) / 5;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? 10 * mag;
  for (let k = Math.ceil(lo / step - 1e-9); k * step <= hi + step * 1e-6; k++) ticks.push(Number((k * step).toPrecision(12)));
  return { map: (v) => r0 + ((v - lo) / (hi - lo)) * (r1 - r0), ticks, min: lo, max: hi };
}

function formatter(format: string | undefined, unit: string | undefined) {
  return (v: number): string => {
    const plain = String(Number(v.toPrecision(6)));
    let out = plain;
    const m = format?.match(/^\.(\d)([f%])$/);
    if (m) out = m[2] === '%' ? `${(v * 100).toFixed(Number(m[1]))}%` : v.toFixed(Number(m[1]));
    else if (format && /\{(value)?\}/.test(format)) return format.replace(/\{(value)?\}/, plain);
    return out + (unit ?? '');
  };
}

const marker = (kind: string, x: number, y: number, r: number, fill: string) => {
  const attrs = `fill="${fill}" stroke="#FFFFFF" stroke-width="0.8"`;
  if (kind === 'none') return '';
  if (kind === 'square') return `<rect x="${fmt(x - r)}" y="${fmt(y - r)}" width="${fmt(2 * r)}" height="${fmt(2 * r)}" ${attrs}/>`;
  if (kind === 'triangle') return `<path d="M ${fmt(x)} ${fmt(y - r * 1.2)} L ${fmt(x + r * 1.1)} ${fmt(y + r * 0.8)} L ${fmt(x - r * 1.1)} ${fmt(y + r * 0.8)} Z" ${attrs}/>`;
  if (kind === 'diamond') return `<path d="M ${fmt(x)} ${fmt(y - r * 1.3)} L ${fmt(x + r * 1.3)} ${fmt(y)} L ${fmt(x)} ${fmt(y + r * 1.3)} L ${fmt(x - r * 1.3)} ${fmt(y)} Z" ${attrs}/>`;
  return `<circle cx="${fmt(x)}" cy="${fmt(y)}" r="${fmt(r)}" ${attrs}/>`;
};

type TimelineSpec = Extract<PlotSpec, { kind: 'timeline' }>;
type HeatmapSpec = Extract<PlotSpec, { kind: 'heatmap' }>;
interface PlotResult { width: number; height: number; body: string }

const AXIS_TITLE = 12;
const sideTitle = (s: string, y: number) => `<g transform="translate(12, ${fmt(y)}) rotate(-90)">${text(s, 0, 0, AXIS_TITLE)}</g>`;

const PHASE_COLOR: Record<string, string> = {
  forward: PLOT_PALETTE[0], backward: PLOT_PALETTE[1], comm: PLOT_PALETTE[4], bubble: '#D9D9E0',
  prefill: PLOT_PALETTE[2], decode: PLOT_PALETTE[0], custom: '#8C8C8C',
};

/** Compact Gantt: one darkgrid row per lane. */
function layoutTimeline(p: TimelineSpec): PlotResult {
  const ROW = 30;
  const laneW = Math.max(...p.lanes.map((l) => width(l)));
  const x0 = laneW + 16 + (p.yLabel ? 20 : 0);
  const y0 = 14 + (p.markers?.some((m) => m.label) ? 14 : 0);
  const areaW = p.width ?? 380;
  const areaH = p.height ?? p.lanes.length * ROW;
  const row = areaH / p.lanes.length;
  const laneY = (lane: number | string) => y0 + row * ((typeof lane === 'number' ? lane : p.lanes.indexOf(lane)) + 0.5);
  const markers = p.markers ?? [];
  const deps = p.dependencies ?? [];
  const times = [...p.blocks.flatMap((b) => [b.start, b.end]), ...markers.map((m) => m.at), ...deps.flatMap((d) => [d.fromTime, d.toTime])];
  const t = makeScale(times, false, p.xDomain ?? [Math.min(0, ...times), Math.max(...times)], x0, x0 + areaW, false);
  const at = (v: number) => t.map(Math.max(t.min, Math.min(t.max, v)));
  const tick = formatter(undefined, p.xUnit);
  const out: string[] = [];
  const path = (d: string, color: string, w: number, dash = '') =>
    `<path d="${d}" fill="none" stroke="${color}" stroke-width="${w}"${dash ? ` stroke-dasharray="${dash}"` : ''}/>`;
  const dashOf = (style: string) => (style === 'dotted' ? '2 3' : style === 'dashed' ? '5 3' : '');

  if (p.grid !== false) out.push(`<rect x="${fmt(x0)}" y="${fmt(y0)}" width="${fmt(areaW)}" height="${fmt(areaH)}" fill="#EFEFF4"/>`);
  else out.push(path(`M ${fmt(x0)} ${fmt(y0)} V ${fmt(y0 + areaH)} H ${fmt(x0 + areaW)}`, AXIS_INK, 0.9));
  for (const v of t.ticks) {
    if (p.grid !== false) out.push(path(`M ${fmt(t.map(v))} ${fmt(y0)} V ${fmt(y0 + areaH)}`, '#FFFFFF', 0.9));
    out.push(text(tick(v), t.map(v), y0 + areaH + 12));
  }
  p.lanes.forEach((l, i) => out.push(text(l, x0 - 8 - width(l), laneY(i), TICK, 'left')));
  for (const b of p.blocks) {
    const [a, w] = [at(b.start), at(b.end) - at(b.start)];
    const h = row * 0.64;
    if (w <= 0) continue;
    const quiet = b.hatched || b.phase === 'bubble';
    const color = safeColor(b.color) ?? (b.role && roleColor[b.role]) ?? PHASE_COLOR[b.phase ?? 'forward'];
    const outline = b.dashed ? `stroke="${AXIS_INK}" stroke-width="0.9" stroke-dasharray="4 3"` : 'stroke="#FFFFFF" stroke-width="0.8"';
    out.push(`<rect x="${fmt(a)}" y="${fmt(laneY(b.lane) - h / 2)}" width="${fmt(w)}" height="${fmt(h)}" fill="${color}"${quiet ? ' fill-opacity="0.45"' : ''} ${outline}/>`);
    if (b.label && width(b.label, 10) <= w - 4) out.push(text(b.label, a + w / 2, laneY(b.lane), 10, 'center', 400, quiet || b.color ? TEXT : '#FFFFFF'));
  }
  for (const d of deps) out.push(path(`M ${fmt(at(d.fromTime))} ${fmt(laneY(d.fromLane))} L ${fmt(at(d.toTime))} ${fmt(laneY(d.toLane))}`, AXIS_INK, 1, dashOf(d.style)));
  for (const m of markers) {
    out.push(path(`M ${fmt(at(m.at))} ${fmt(y0 - 4)} V ${fmt(y0 + areaH)}`, safeColor(m.color) ?? PLOT_PALETTE[3], 1.2, dashOf(m.style)));
    if (m.label) out.push(text(m.label, Math.max(width(m.label) / 2, at(m.at)), y0 - 12));
  }
  const W = Math.max(x0 + areaW + 16, ...markers.map((m) => at(m.at) + width(m.label ?? '') / 2 + 4));
  const H = y0 + areaH + 26 + (p.xLabel ? 20 : 0);
  if (p.xLabel) out.push(text(p.xLabel, x0 + areaW / 2, H - 11, AXIS_TITLE));
  if (p.yLabel) out.push(sideTitle(p.yLabel, y0 + areaH / 2));
  return { width: Math.ceil(W), height: Math.ceil(H), body: out.join('\n') };
}

const RAMPS = {
  diverging: ['#3B4CC0', '#8DB0FE', '#DDDDDD', '#F4987A', '#B40426'],
  sequential: ['#F7FBFF', '#C6DBEF', '#6BAED6', '#2171B5', '#08306B'],
  viridis: ['#440154', '#3B528B', '#21918C', '#5EC962', '#FDE725'],
} as const;

function rampColor(stops: readonly string[], f: number): { fill: string; dark: boolean } {
  const pos = Math.max(0, Math.min(1, f)) * (stops.length - 1);
  const k = Math.min(stops.length - 2, Math.floor(pos));
  const channels = [1, 3, 5].map((i) => {
    const [a, b] = [stops[k], stops[k + 1]].map((c) => parseInt(c.slice(i, i + 2), 16));
    return Math.round(a + (b - a) * (pos - k));
  });
  const luminance = (0.299 * channels[0] + 0.587 * channels[1] + 0.114 * channels[2]) / 255;
  return { fill: `#${channels.map((c) => c.toString(16).padStart(2, '0')).join('')}`, dark: luminance < 0.55 };
}

/** seaborn.heatmap look: white cell seams, optional annotations, slim colorbar. */
function layoutHeatmap(p: HeatmapSpec): PlotResult {
  const [nr, nc] = [p.rows.length, p.cols.length];
  const fmtV = formatter(p.yFormat, p.yUnit);
  const shown = (r: number, c: number) => p.triangle === 'full' || (p.triangle === 'lower' ? c <= r : c >= r);
  const label = (r: number, c: number) => p.cellLabels?.[r]?.[c] ?? (p.showValues && p.values[r][c] !== null ? fmtV(p.values[r][c]!) : '');
  const finite = p.values.flat().filter((v): v is number => v !== null);
  const peak = finite.length ? Math.max(...finite.map(Math.abs)) || 1 : 1;
  let [lo, hi] = p.valueDomain ?? (p.palette === 'diverging' ? [-peak, peak] : finite.length ? [Math.min(...finite), Math.max(...finite)] : [0, 1]);
  if (hi <= lo) [lo, hi] = [lo - 0.5, lo + 0.5];

  const labelW = Math.max(0, ...p.values.flatMap((row, r) => row.map((_, c) => (label(r, c) ? width(label(r, c), 10) : 0))));
  const cell = Math.max(28, labelW + 8);
  const areaW = p.width ?? nc * cell;
  const areaH = p.height ?? nr * Math.min(cell, 36);
  const [cw, ch] = [areaW / nc, areaH / nr];
  const x0 = Math.max(...p.rows.map((l) => width(l))) + 14 + (p.yLabel ? 20 : 0);
  const y0 = 12;
  const turned = Math.max(...p.cols.map((c) => width(c))) > cw - 4;
  const colH = turned ? Math.max(...p.cols.map((c) => width(c))) + 10 : 20;
  const out: string[] = [];
  p.values.forEach((row, r) => row.forEach((v, c) => {
    if (!shown(r, c)) return;
    const paint = v === null ? { fill: '#EFEFF4', dark: false } : rampColor(RAMPS[p.palette], (v - lo) / (hi - lo));
    out.push(`<rect x="${fmt(x0 + c * cw)}" y="${fmt(y0 + r * ch)}" width="${fmt(cw)}" height="${fmt(ch)}" fill="${paint.fill}" stroke="#FFFFFF" stroke-width="0.8"/>`);
    const s = label(r, c);
    if (s && width(s, 10) <= cw) out.push(text(s, x0 + (c + 0.5) * cw, y0 + (r + 0.5) * ch, 10, 'center', 400, paint.dark ? '#FFFFFF' : TEXT));
  }));
  p.rows.forEach((l, r) => out.push(text(l, x0 - 7 - width(l), y0 + (r + 0.5) * ch, TICK, 'left')));
  p.cols.forEach((l, c) => {
    const x = x0 + (c + 0.5) * cw;
    out.push(turned
      ? `<g transform="translate(${fmt(x)}, ${fmt(y0 + areaH + 6 + width(l) / 2)}) rotate(-90)">${text(l, 0, 0)}</g>`
      : text(l, x, y0 + areaH + 12));
  });

  const bx = x0 + areaW + 14;
  const STEPS = 32;
  for (let k = 0; k < STEPS; k++) {
    // Overlap neighbours slightly so no seams show between the steps.
    const y = y0 + (areaH * k) / STEPS;
    out.push(`<rect x="${fmt(bx)}" y="${fmt(y)}" width="10" height="${fmt(Math.min(areaH / STEPS + 0.6, y0 + areaH - y))}" fill="${rampColor(RAMPS[p.palette], 1 - k / (STEPS - 1)).fill}" stroke="none"/>`);
  }
  const bar = makeScale([], false, [lo, hi], y0 + areaH, y0, false);
  for (const v of bar.ticks) out.push(text(fmtV(v), bx + 15, bar.map(v), 10, 'left'));
  const tickW = Math.max(0, ...bar.ticks.map((v) => width(fmtV(v), 10)));
  if (p.colorbarLabel) out.push(`<g transform="translate(${fmt(bx + 26 + tickW)}, ${fmt(y0 + areaH / 2)}) rotate(-90)">${text(p.colorbarLabel, 0, 0)}</g>`);
  const W = bx + 15 + tickW + 6 + (p.colorbarLabel ? 16 : 0);
  // Rotated titles may be longer than a small matrix is tall.
  const long = Math.max(p.colorbarLabel ? width(p.colorbarLabel) : 0, p.yLabel ? width(p.yLabel, AXIS_TITLE) : 0);
  const spill = Math.max(0, long / 2 - areaH / 2 - y0);
  const H = Math.max(y0 + areaH + colH + (p.xLabel ? 20 : 0), y0 + areaH / 2 + long / 2);
  if (p.xLabel) out.push(text(p.xLabel, x0 + areaW / 2, y0 + areaH + colH + 8, AXIS_TITLE));
  if (p.yLabel) out.push(sideTitle(p.yLabel, y0 + areaH / 2));
  const body = out.join('\n');
  return { width: Math.ceil(W), height: Math.ceil(H + spill), body: spill ? `<g transform="translate(0, ${fmt(spill)})">${body}</g>` : body };
}

export function layoutPlot(p: PlotSpec): PlotResult {
  if (p.kind === 'timeline') return layoutTimeline(p);
  if (p.kind === 'heatmap') return layoutHeatmap(p);
  const isBar = p.kind === 'bar' || p.kind === 'grouped-bar';
  const horizontal = isBar && p.orientation === 'horizontal';
  const dark = p.grid !== false;
  const fmtY = formatter(p.yFormat, p.yUnit);
  const fmtX = formatter(undefined, p.xUnit);

  const series = p.kind === 'bar'
    ? [{ name: '', color: PLOT_PALETTE[0] }]
    : p.series.map((s, i) => {
        const slot = ownLookup(p.entitySlots, s.name);
        const color =
          sanitizeSvgColor(s.color) ??
          sanitizeSvgColor(ownLookup(p.entityColors, s.name)) ??
          (slot !== undefined ? PLOT_PALETTE[slot % PLOT_PALETTE.length] : undefined) ??
          (s.role && roleColor[s.role]) ??
          PLOT_PALETTE[i % PLOT_PALETTE.length];
        return { name: s.name, color };
      });

  let categories: string[] | null = null;
  if (p.kind === 'bar') categories = p.bars.map((b) => b.label);
  else if (p.kind === 'grouped-bar') categories = p.categories;
  else if (p.series.some((s) => s.points.some((pt) => typeof pt.x === 'string'))) {
    categories = [...new Set(p.series.flatMap((s) => s.points.map((pt) => String(pt.x))))];
  }

  const values: number[] = [];
  if (p.kind === 'bar') p.bars.forEach((b) => values.push(b.value + (b.error ?? 0), b.value - (b.error ?? 0)));
  else if (p.kind === 'grouped-bar') p.series.forEach((s) => s.values.forEach((v, i) => values.push(v + (s.errors?.[i] ?? 0), v - (s.errors?.[i] ?? 0))));
  else p.series.forEach((s) => s.points.forEach((pt) => values.push(pt.y + (pt.error ?? 0), pt.y - (pt.error ?? 0), ...(pt.band ?? []))));
  if (p.baseline?.axis === 'y') values.push(p.baseline.value);
  (p.annotations ?? []).forEach((a) => values.push(a.y));

  // Plot area and margins
  const catW = categories ? Math.max(...categories.map((c) => width(c))) : 0;
  const perCat = isBar ? Math.max(catW + 12, p.kind === 'grouped-bar' ? series.length * 18 + 18 : 46) : 0;
  const areaW = p.width ?? Math.max(320, horizontal || !categories ? 340 : perCat * categories.length);
  const areaH = p.height ?? (horizontal && categories ? Math.max(200, categories.length * Math.max(28, series.length * 16 + 10)) : 220);
  const legend = p.legend !== 'none' && p.kind !== 'bar';
  const legendItemW = series.map((s) => width(s.name) + 30);
  const legendColW = Math.max(0, ...legendItemW);
  const left = horizontal ? catW + 16 + (p.xLabel ? 20 : 0) : 52 + (p.yLabel ? 18 : 0);
  const legendRows: number[][] = [[]];
  let used = 0;
  legendItemW.forEach((w, i) => {
    if (used + w > areaW && used) {
      legendRows.push([]);
      used = 0;
    }
    legendRows[legendRows.length - 1].push(i);
    used += w;
  });
  const betterH = p.better ? 14 : 0;
  const top = 14 + (legend && p.legend === 'top' ? legendRows.length * 17 + 4 : 0) + (p.significance?.length ?? 0) * 18 + betterH;
  const right = 16 + (legend && p.legend === 'right' ? legendColW + 8 : 0);
  const wrapCats = !horizontal && categories && catW > areaW / categories.length - 4;
  const bottom = 26 + (wrapCats ? 14 : 0) + ((horizontal ? p.yLabel : p.xLabel) ? 20 : 0);
  const W = left + areaW + right;
  const H = top + areaH + bottom;
  const x0 = left;
  const y0 = top;

  // Scales: `val` maps the measured axis, `pos` maps categories or numeric x.
  const val = makeScale(values, p.yScale === 'log', p.yDomain, horizontal ? x0 : y0 + areaH, horizontal ? x0 + areaW : y0, isBar, isBar && p.showValues ? 0.14 : 0.08);
  const band = categories ? (horizontal ? areaH : areaW) / categories.length : 0;
  const xs: number[] = [];
  if (p.kind === 'line' || p.kind === 'scatter') p.series.forEach((s) => s.points.forEach((pt) => typeof pt.x === 'number' && xs.push(pt.x)));
  if (p.baseline?.axis === 'x') xs.push(p.baseline.value);
  const num = categories ? null : makeScale(xs, p.xScale === 'log', p.xDomain, x0, x0 + areaW, false);
  const catCenter = (i: number) => (horizontal ? y0 : x0) + band * (i + 0.5);
  const xPos = (v: number | string) => (categories
    ? catCenter(Math.max(0, typeof v === 'number' && !categories.includes(String(v)) ? v : categories.indexOf(String(v))))
    : num!.map(Number(v)));

  const out: string[] = [];
  const seg = (ax: number, ay: number, bx: number, by: number, color: string, w: number, dash = '') =>
    `<path d="M ${fmt(ax)} ${fmt(ay)} L ${fmt(bx)} ${fmt(by)}" fill="none" stroke="${color}" stroke-width="${w}"${dash ? ` stroke-dasharray="${dash}"` : ''}/>`;

  if (dark) out.push(`<rect x="${fmt(x0)}" y="${fmt(y0)}" width="${fmt(areaW)}" height="${fmt(areaH)}" fill="#EFEFF4"/>`);
  for (const t of val.ticks) {
    const at = val.map(t);
    if (horizontal) {
      if (dark) out.push(seg(at, y0, at, y0 + areaH, '#FFFFFF', 0.9));
      out.push(text(fmtY(t), at, y0 + areaH + 12));
    } else {
      if (dark) out.push(seg(x0, at, x0 + areaW, at, '#FFFFFF', 0.9));
      else out.push(seg(x0 - 3, at, x0, at, AXIS_INK, 0.8));
      out.push(text(fmtY(t), x0 - 7 - width(fmtY(t)), at, TICK, 'left'));
    }
  }
  if (categories) {
    categories.forEach((c, i) => {
      if (horizontal) out.push(text(c, x0 - 8 - width(c), catCenter(i), TICK, 'left'));
      else out.push(text(c, catCenter(i), y0 + areaH + 12 + (wrapCats && i % 2 ? 13 : 0)));
    });
  } else {
    for (const t of num!.ticks) {
      const at = num!.map(t);
      if (dark) out.push(seg(at, y0, at, y0 + areaH, '#FFFFFF', 0.9));
      else out.push(seg(at, y0 + areaH, at, y0 + areaH + 3, AXIS_INK, 0.8));
      out.push(text(fmtX(t), at, y0 + areaH + 12));
    }
  }
  if (!dark) {
    out.push(seg(x0, y0, x0, y0 + areaH, AXIS_INK, 0.9), seg(x0, y0 + areaH, x0 + areaW, y0 + areaH, AXIS_INK, 0.9));
  }

  const overlay: string[] = [];
  const anchors = new Map<string, { x: number; y: number }>();
  const errorBar = (at: number, lo: number, hi: number, horiz: boolean) => {
    const [a, b] = [val.map(lo), val.map(hi)];
    return horiz
      ? seg(a, at, b, at, AXIS_INK, 1.1) + seg(a, at - 3, a, at + 3, AXIS_INK, 1.1) + seg(b, at - 3, b, at + 3, AXIS_INK, 1.1)
      : seg(at, a, at, b, AXIS_INK, 1.1) + seg(at - 3, a, at + 3, a, AXIS_INK, 1.1) + seg(at - 3, b, at + 3, b, AXIS_INK, 1.1);
  };

  if (p.kind === 'bar' || p.kind === 'grouped-bar') {
    const groupW = band * 0.76;
    const barW = groupW / series.length;
    const base = val.map(Math.max(val.min, Math.min(val.max, p.yScale === 'log' ? val.min : 0)));
    series.forEach((s, si) => {
      categories!.forEach((c, ci) => {
        const bar = p.kind === 'bar' ? p.bars[ci] : undefined;
        const v = bar ? bar.value : (p as Extract<PlotSpec, { kind: 'grouped-bar' }>).series[si].values[ci];
        const err = bar ? bar.error : (p as Extract<PlotSpec, { kind: 'grouped-bar' }>).series[si].errors?.[ci];
        const barSlot = bar ? ownLookup(p.entitySlots, bar.label) : undefined;
        const color = bar
          ? sanitizeSvgColor(bar.color) ??
            sanitizeSvgColor(ownLookup(p.entityColors, bar.label)) ??
            (barSlot !== undefined ? PLOT_PALETTE[barSlot % PLOT_PALETTE.length] : undefined) ??
            (bar.role && roleColor[bar.role]) ??
            (bar.highlight ? PLOT_PALETTE[1] : s.color)
          : s.color;
        const at = catCenter(ci) - groupW / 2 + si * barW;
        const end = val.map(Math.max(val.min, Math.min(val.max, v)));
        const rawSize = Math.abs(end - base);
        const isZero = Math.abs(v) < 1e-12;
        const size = isZero && rawSize < 1.8 ? 2 : rawSize;
        const lo = isZero && rawSize < 1.8
          ? (horizontal ? (val.max <= 0 ? base - size : base) : (val.max <= 0 ? base : base - size))
          : Math.min(base, end);
        out.push(horizontal
          ? `<rect x="${fmt(lo)}" y="${fmt(at)}" width="${fmt(size)}" height="${fmt(barW)}" fill="${color}" stroke="#FFFFFF" stroke-width="0.6"/>`
          : `<rect x="${fmt(at)}" y="${fmt(lo)}" width="${fmt(barW)}" height="${fmt(size)}" fill="${color}" stroke="#FFFFFF" stroke-width="0.6"/>`);
        if (err) overlay.push(errorBar(at + barW / 2, v - err, v + err, horizontal));
        const tip = val.map(Math.max(val.min, Math.min(val.max, v + (err ?? 0))));
        anchors.set(p.kind === 'bar' ? c : `${c}/${s.name}`, { x: at + barW / 2, y: tip });
        if (p.showValues) {
          const label = bar?.valueLabel ?? fmtY(v);
          if (horizontal) overlay.push(text(label, val.map(v + (v < 0 ? -(err ?? 0) : err ?? 0)) + (v < 0 ? -width(label, 10) - 4 : 4), at + barW / 2, 10, 'left'));
          else if (width(label, 10) <= barW + 8) overlay.push(text(label, at + barW / 2, v < 0 ? val.map(v - (err ?? 0)) + 9 : tip - 8, 10));
        }
      });
    });
  } else {
    p.series.forEach((s, si) => {
      const color = series[si].color;
      const pts = s.points.map((pt) => ({ pt, x: xPos(pt.x), y: val.map(pt.y) }));
      const connect = s.connect ?? p.kind === 'line';
      const bandPts = pts.filter((q) => q.pt.band);
      if (bandPts.length > 1) {
        const upper = bandPts.map((q) => `${fmt(q.x)} ${fmt(val.map(q.pt.band![1]))}`);
        const lower = bandPts.map((q) => `${fmt(q.x)} ${fmt(val.map(q.pt.band![0]))}`).reverse();
        out.push(`<path d="M ${[...upper, ...lower].join(' L ')} Z" fill="${color}" fill-opacity="0.2" stroke="none"/>`);
      }
      if (connect && pts.length > 1) {
        const dash = s.style === 'dashed' ? '7 4' : s.style === 'dotted' ? '2 3' : '';
        out.push(`<path d="${pts.map((q, i) => `${i ? 'L' : 'M'} ${fmt(q.x)} ${fmt(q.y)}`).join(' ')}" fill="none" stroke="${color}" stroke-width="2.2" stroke-linejoin="round"${dash ? ` stroke-dasharray="${dash}"` : ''}/>`);
      }
      for (const q of pts) {
        if (q.pt.error) overlay.push(errorBar(q.x, q.pt.y - q.pt.error, q.pt.y + q.pt.error, false));
        overlay.push(marker(s.marker ?? 'circle', q.x, q.y, q.pt.size ?? (q.pt.highlight ? 5.5 : 3.8), color));
        anchors.set(`${s.name}/${q.pt.x}`, { x: q.x, y: q.y });
        anchors.set(s.name, { x: q.x, y: q.y });
        const label = q.pt.label ?? (p.showValues ? fmtY(q.pt.y) : undefined);
        if (label) overlay.push(text(label, Math.max(width(label, 10) / 2, Math.min(W - width(label, 10) / 2, q.x)), q.y - 11, 10, 'center', q.pt.highlight ? 700 : 400));
      }
    });
  }
  out.push(...overlay);

  if (p.baseline) {
    const { value, label, axis, style } = p.baseline;
    const dash = style === 'dotted' ? '2 3' : '6 4';
    const alongX = axis === 'x' && num;
    const at = alongX ? num.map(value) : val.map(value);
    if (alongX || horizontal) {
      out.push(seg(at, y0, at, y0 + areaH, '#555555', 1.2, dash));
      if (label) out.push(text(label, Math.min(at + 4, W - width(label) - 2), y0 + 9, TICK, 'left'));
    } else if (axis === 'y') {
      out.push(seg(x0, at, x0 + areaW, at, '#555555', 1.2, dash));
      if (label) out.push(text(label, x0 + areaW - width(label) - 4, at - 8, TICK, 'left'));
    }
  }

  // Significance brackets stack above the plot area.
  (p.significance ?? []).forEach((sig, i) => {
    const a = anchors.get(sig.from);
    const b = anchors.get(sig.to);
    if (!a || !b || horizontal) return;
    const y = y0 - 6 - i * 18;
    out.push(`<path d="M ${fmt(a.x)} ${fmt(y + 4)} V ${fmt(y)} H ${fmt(b.x)} V ${fmt(y + 4)}" fill="none" stroke="${AXIS_INK}" stroke-width="1"/>`);
    out.push(text(sig.label, (a.x + b.x) / 2, y - 7));
  });

  for (const a of p.annotations ?? []) {
    const px = horizontal ? val.map(a.y) : xPos(a.x);
    const py = horizontal ? xPos(a.x) : val.map(a.y);
    const half = width(a.text) / 2;
    const tx = Math.max(x0 + half + 2, Math.min(x0 + areaW - half - 2, px + (a.dx ?? 0)));
    const ty = Math.max(y0 + 8, Math.min(y0 + areaH - 8, py + (a.dy ?? -14)));
    if (Math.hypot(tx - px, ty - py) > 24) out.push(seg(px, py, tx, ty + (ty < py ? 8 : -8), '#555555', 0.8));
    out.push(text(a.text, tx, ty, TICK, 'center', 400, (a.role && roleColor[a.role]) ?? TEXT));
  }

  if (legend) {
    const swatch = (i: number, x: number, y: number) => {
      const s = series[i];
      const mark = p.kind === 'grouped-bar'
        ? `<rect x="${fmt(x)}" y="${fmt(y - 5)}" width="14" height="10" fill="${s.color}"/>`
        : (p.kind === 'line' ? seg(x, y, x + 16, y, s.color, 2.2) : '') + marker((p as Extract<PlotSpec, { kind: 'line' }>).series[i].marker ?? 'circle', x + 8, y, 3.5, s.color);
      return mark + text(s.name, x + 21, y, TICK, 'left');
    };
    if (p.legend === 'top') {
      legendRows.forEach((row, r) => {
        let x = x0 + (areaW - row.reduce((sum, i) => sum + legendItemW[i], 0)) / 2;
        for (const i of row) {
          out.push(swatch(i, x, 12 + r * 17));
          x += legendItemW[i];
        }
      });
    } else {
      const boxH = series.length * 17 + 8;
      const outside = p.legend === 'right';
      const bx = outside ? x0 + areaW + 8 : p.legend.endsWith('l') ? x0 + 8 : x0 + areaW - legendColW - 8;
      const by = outside ? y0 : p.legend.startsWith('inside-b') ? y0 + areaH - boxH - 8 : y0 + 8;
      if (!outside) out.push(`<rect x="${fmt(bx)}" y="${fmt(by)}" width="${fmt(legendColW)}" height="${fmt(boxH)}" rx="3" fill="#FFFFFF" fill-opacity="0.85" stroke="#CCCCCC" stroke-width="0.9"/>`);
      series.forEach((_, i) => out.push(swatch(i, bx + 5, by + 12 + i * 17)));
    }
  }

  const xTitle = horizontal ? p.yLabel : p.xLabel;
  const yTitle = horizontal ? p.xLabel : p.yLabel;
  if (xTitle) out.push(text(xTitle, x0 + areaW / 2, H - 11, 12));
  if (yTitle) out.push(`<g transform="translate(${fmt(12)}, ${fmt(y0 + areaH / 2)}) rotate(-90)">${text(yTitle, 0, 0, 12)}</g>`);
  if (p.better) {
    const cueText = p.better === 'higher' ? 'higher is better' : 'lower is better';
    const cueW = width(cueText, 9);
    const sigStackH = !horizontal && p.significance?.length ? p.significance.length * 18 : 0;
    const cueY = Math.max(8, y0 - 7 - sigStackH);
    const ax = Math.max(x0 + 4, x0 + areaW - cueW - 9);
    const arrow = p.better === 'higher'
      ? `<path d="M ${fmt(ax)} ${fmt(cueY + 3.2)} V ${fmt(cueY - 3)} M ${fmt(ax - 2.3)} ${fmt(cueY - 0.6)} L ${fmt(ax)} ${fmt(cueY - 3.2)} L ${fmt(ax + 2.3)} ${fmt(cueY - 0.6)}" fill="none" stroke="#555555" stroke-width="1" stroke-linecap="round" stroke-linejoin="round"/>`
      : `<path d="M ${fmt(ax)} ${fmt(cueY - 3.2)} V ${fmt(cueY + 3)} M ${fmt(ax - 2.3)} ${fmt(cueY + 0.6)} L ${fmt(ax)} ${fmt(cueY + 3.2)} L ${fmt(ax + 2.3)} ${fmt(cueY + 0.6)}" fill="none" stroke="#555555" stroke-width="1" stroke-linecap="round" stroke-linejoin="round"/>`;
    out.push(arrow + text(cueText, ax + 5, cueY, 9, 'left', 400, '#555555'));
  }

  return { width: Math.ceil(W), height: Math.ceil(H), body: out.join('\n') };
}
