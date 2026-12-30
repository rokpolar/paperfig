import type { DiagramLayout, DiagramSpec, SemanticRole } from '../../core/schema';
import { fmt, measureRichLine, renderRichLineSvg } from '../../core/math';
import { AXIS_W, BASELINE_GREY, FONT, INK, PLOT_PALETTE, ROLE_WIRE, SIZE, WHISKER_W } from './tokens';

type CorePlot = NonNullable<DiagramLayout['plot']>;
type Label = CorePlot['labels'][number];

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
  const [width, height] = angle ? [h, m.width] : [m.width, h];
  return { kind, text, size, bold, angle, ink: 'axis', x: cx - width / 2, y: cy - height / 2, width, height };
};

interface Mark { series: number; cat: number; value: number; error: number; pos: number; thick: number; color: string; label?: string; highlight: boolean }

export function computeNaturePlot(spec: DiagramSpec): DiagramLayout {
  const p = spec.plot!;
  const isBar = p.kind === 'bar' || p.kind === 'grouped-bar';
  const horizontal = isBar && p.orientation === 'horizontal';
  const names = p.kind === 'bar' ? p.bars.map((b) => b.label) : p.series.map((s) => s.name);
  const categories = p.kind === 'bar' ? p.bars.map((b) => b.label) : p.kind === 'grouped-bar' ? p.categories : [];
  const colorFor = (i: number, role?: SemanticRole) => {
    if (p.kind === 'line' || p.kind === 'scatter' || p.kind === 'grouped-bar') {
      // Multi-series Nature plots always cycle distinct Okabe-Ito / NPG colors so series never collide.
      return PLOT_PALETTE[i % PLOT_PALETTE.length];
    }
    return role && role !== 'neutral' ? ROLE_WIRE[role] : PLOT_PALETTE[i % PLOT_PALETTE.length];
  };
  const anyHighlight = p.kind === 'bar' && p.bars.some((b) => b.highlight);
  const seriesColors = p.kind === 'bar'
    ? p.bars.map((b, i) => (b.role && b.role !== 'neutral' ? ROLE_WIRE[b.role] : (anyHighlight ? b.highlight : i === 0) ? PLOT_PALETTE[0] : BASELINE_GREY))
    : p.series.map((s, i) => colorFor(i, s.role));

  const W = p.width ?? Math.max(300, Math.min(640, isBar ? categories.length * Math.max(64, (p.kind === 'grouped-bar' ? p.series.length : 1) * 20 + 28) + 90 : 360));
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
  const val = domainOf(values, p.yDomain, p.yScale === 'log', isBar && p.yScale !== 'log');
  const xIsCategory = !isBar && catX.some((v) => typeof v !== 'number');
  const xCats = xIsCategory ? [...new Set(catX.map(String))] : [];
  const xDom = !isBar && !xIsCategory ? domainOf(catX as number[], p.xDomain, p.xScale === 'log', false) : undefined;

  // Legend (frameless; square swatches)
  const legendMode = p.legend ?? 'none';
  const showLegend = legendMode !== 'none' && !(p.kind === 'bar');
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
  const right = pad + (legendMode === 'right' && showLegend ? legendColW + 10 : 8);
  const areaW = Math.max(120, W - left - right);
  const slot = categories.length ? areaW / categories.length : xCats.length ? areaW / xCats.length : 0;
  const xTickLines = horizontal ? [] : (categories.length ? categories : xCats).map((c) => wrapToWidth(c, slot - 6, SIZE.tick));
  const tickRows = Math.max(1, ...xTickLines.map((l) => l.length));
  const bottom = pad + 8 + tickRows * 13 + (bottomTitle ? 19 : 0);
  let top = pad + legendH + 6;
  const areaH = Math.max(100, H - top - bottom);
  const x0 = left, x1 = left + areaW;

  // Significance brackets are stacked first (area-relative) so headroom can be reserved for them.
  const bars: Mark[] = [];
  const band = horizontal ? areaH / Math.max(1, categories.length) : slot;
  if (p.kind === 'bar') {
    const thick = Math.min(band * 0.68, 46);
    p.bars.forEach((b, i) => bars.push({
      series: i, cat: i, value: b.value, error: b.error ?? 0, pos: band * (i + 0.5), thick,
      color: seriesColors[i], label: b.valueLabel, highlight: Boolean(b.highlight),
    }));
  } else if (p.kind === 'grouped-bar') {
    const n = p.series.length;
    const thick = Math.min((band * 0.76) / n, 34);
    p.series.forEach((s, j) => s.values.forEach((v, i) => bars.push({
      series: j, cat: i, value: v, error: s.errors?.[i] ?? 0, pos: band * (i + 0.5) + (j - (n - 1) / 2) * thick,
      thick, color: seriesColors[j], highlight: Boolean(s.highlight),
    })));
  }
  const rel = scale(val.domain, p.yScale === 'log', 0, horizontal ? areaW : areaH);
  const tipOf = (b: Mark) => rel(b.value + b.error) + (p.showValues ? (horizontal ? 36 : 13) : 0);
  const refs = (ref: string): Mark | undefined => {
    const at = ref.lastIndexOf('@');
    if (at > 0) return bars.find((b) => names[b.series] === ref.slice(0, at) && categories[b.cat] === ref.slice(at + 1));
    if (p.kind === 'grouped-bar' && categories.includes(ref)) {
      const own = bars.filter((b) => categories[b.cat] === ref);
      return { ...own[0], pos: own.reduce((s, b) => s + b.pos, 0) / own.length, value: Math.max(...own.map((b) => b.value + b.error)), error: 0 };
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
      r = { x: Math.min(a, c), y: y0 + b.pos - b.thick / 2, width: Math.abs(c - a), height: b.thick };
    } else {
      const a = v ? y1 : vy(base), c = vy(b.value);
      r = { x: x0 + b.pos - b.thick / 2, y: Math.min(a, c), width: b.thick, height: Math.abs(c - a) };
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
      labels.push(horizontal
        ? textLabel('value', text, vx(b.value + b.error) + m.width / 2 + 4, y0 + b.pos, SIZE.detail)
        : textLabel('value', text, x0 + b.pos, vy(b.value + b.error) - 8, SIZE.detail));
    }
  }

  // Lines and scatter
  const traces: CorePlot['traces'] = [];
  const symbols: CorePlot['symbols'] = [];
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

  const core: CorePlot = {
    area: { x: x0, y: y0, width: areaW, height: areaH },
    horizontal, isBar, series: names.map((name, i) => ({
      name, role: 'neutral' as SemanticRole, marker: 'none' as const, dash: '', connect: false, highlight: false,
      points: bars.filter((b) => b.series === i).map((b) => ({ x: b.cat, y: b.value, error: b.error })),
    })),
    labels, grid: '', axes: `M${fmt(x0)} ${fmt(y0)}V${fmt(y1)}H${fmt(x1)}`, traces, bars: coreBars, symbols,
    errors: errorStems, errorStems, errorCaps: '',
  };
  if (reference) core.reference = reference;
  const data: NaturePlotData = { marks, labels };
  return {
    system: 'nature-editorial',
    systemData: { plot: data },
    plot: core,
    spec, width: totalW, height: totalH, offsetX: 0, offsetY: 0, headerHeight: 0,
    nodes: [], groups: [], edges: [], nodeMap: new Map(), groupMap: new Map(),
  };
}

export function renderNaturePlot(data: NaturePlotData): string {
  const text = data.labels.map((l) => {
    const cx = l.x + l.width / 2, cy = l.y + l.height / 2;
    const svg = renderRichLineSvg(l.text, cx, cy, { fontSize: l.size, fontFamily: FONT, fontWeight: l.bold ? 700 : 400, fill: INK });
    return l.angle ? `<g transform="rotate(${l.angle} ${fmt(cx)} ${fmt(cy)})">${svg}</g>` : svg;
  });
  return `<g>${data.marks.join('')}${text.join('')}</g>`;
}
