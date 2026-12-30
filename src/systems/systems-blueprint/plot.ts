import { escapeXml, fmt, measureRichLine, renderRichLineSvg } from '../../core/math';
import type {
  DiagramLayout,
  DiagramSpec,
  EdgeStyle,
  PlotSpec,
  SemanticRole,
} from '../../core/schema';
import type { SystemRenderOptions } from '../types';
import {
  SYS_CANVAS_BG,
  SYS_INK_MUTED,
  SYS_INK_PRIMARY,
  SYS_PLOT_ROLE_COLOR,
  SYS_PLOT_SERIES,
  SYS_SANS_FONT,
  SYS_SERIF_FONT,
  type SystemsHatchKind,
} from './tokens';

interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

interface Point {
  x: number;
  y: number;
}

type MarkerShape = 'circle' | 'square' | 'triangle' | 'diamond' | 'none';
type LabelKind =
  | 'title'
  | 'subtitle'
  | 'caption'
  | 'tick'
  | 'axis'
  | 'legend'
  | 'baseline'
  | 'value'
  | 'point'
  | 'annotation';

export interface SysPlotLabel extends Rect {
  kind: LabelKind;
  text: string;
  size: number;
  bold: boolean;
  ink: SemanticRole | 'axis' | 'muted';
  color: string;
  angle: number;
  align: 'center' | 'left' | 'right';
}

export interface SysPlotSeries {
  index: number;
  name: string;
  role: SemanticRole;
  fill: string;
  stroke: string;
  hatch: SystemsHatchKind;
  marker: MarkerShape;
  hollow: boolean;
  dash: string;
  connect: boolean;
  highlight: boolean;
  points: Array<{
    x: number | string;
    y: number;
    error?: number;
    label?: string;
    size?: number;
    highlight?: boolean;
    band?: [number, number];
  }>;
}

export interface SysPlotBar extends Rect {
  index: number;
  seriesIndex: number;
  categoryIndex: number;
  fill: string;
  stroke: string;
  hatch: SystemsHatchKind;
  highlight: boolean;
  reverse: boolean;
}

export interface SysPlotSymbol extends Point {
  index: number;
  seriesIndex: number;
  radius: number;
  marker: MarkerShape;
  fill: string;
  stroke: string;
  hollow: boolean;
  highlight: boolean;
}

export interface SysPlotTrace {
  index: number;
  seriesIndex: number;
  stroke: string;
  dash: string;
  line: string;
  bands: string[];
  bandFill: string;
}

export interface SysPlotLegendEntry {
  seriesIndex: number;
  name: string;
  x: number;
  y: number;
  swatchX: number;
  swatchY: number;
  labelX: number;
  labelY: number;
  fill: string;
  stroke: string;
  hatch: SystemsHatchKind;
  dash: string;
  marker: MarkerShape;
  hollow: boolean;
  isBar: boolean;
}

export interface SysPlotSignificance {
  x1: number;
  x2: number;
  y: number;
  tickH: number;
  label: string;
  labelX: number;
  labelY: number;
}

export interface SystemsPlotData {
  area: Rect;
  horizontal: boolean;
  isBar: boolean;
  isGroupedBar: boolean;
  fourSpine: boolean;
  showGrid: boolean;
  series: SysPlotSeries[];
  labels: SysPlotLabel[];
  gridPath: string;
  axesPath: string;
  ticksPath: string;
  traces: SysPlotTrace[];
  bars: SysPlotBar[];
  symbols: SysPlotSymbol[];
  errorStems: string;
  errorCaps: string;
  reference?: { path: string; dash: string };
  legendBox?: Rect;
  legendEntries: SysPlotLegendEntry[];
  significance: SysPlotSignificance[];
}

const PLOT_ROLES: SemanticRole[] = [
  'input',
  'encoder',
  'neutral',
  'attention',
  'output',
  'decoder',
  'accent',
  'freeze',
];

function edgeStyleDash(style?: EdgeStyle): string {
  if (style === 'dashed') return '6 3.5';
  if (style === 'dotted') return '1.8 2.5';
  return '';
}

function niceStep(range: number, targetTicks: number): number {
  if (!Number.isFinite(range) || range <= 0) return 1;
  const rough = range / Math.max(2, targetTicks);
  const exp = Math.floor(Math.log10(rough));
  const base = Math.pow(10, exp);
  const frac = rough / base;
  const nice = frac <= 1.2 ? 1 : frac <= 2.4 ? 2 : frac <= 3.5 ? 2.5 : frac <= 6.5 ? 5 : 10;
  return nice * base;
}

function formatTickValue(v: number, yFormat?: string, unit?: string): string {
  if (!Number.isFinite(v)) return '0';
  let text: string;
  if (yFormat === '%' || yFormat === 'percent') {
    const num = Math.abs(v) <= 1 ? v * 100 : v;
    text = `${Number(num.toFixed(1))}%`;
  } else if (Math.abs(v) >= 1e6) {
    text = `${Number((v / 1e6).toFixed(2))}M`;
  } else if (Math.abs(v) >= 1e4) {
    text = `${Number((v / 1e3).toFixed(1))}k`;
  } else if (Math.abs(v) < 1e-9) {
    text = '0';
  } else if (Number.isInteger(v)) {
    text = String(v);
  } else {
    const decimals = Math.abs(v) < 1 ? 2 : 1;
    text = String(Number(v.toFixed(decimals)));
  }
  if (unit && !text.endsWith(unit)) {
    return `${text}${unit}`;
  }
  return text;
}

function formatBarValue(v: number, yFormat?: string, unit?: string): string {
  if (!Number.isFinite(v)) return '0';
  if (yFormat === '%' || yFormat === 'percent') {
    const num = Math.abs(v) <= 1 ? v * 100 : v;
    return `${num.toFixed(1)}%`;
  }
  const abs = Math.abs(v);
  const core =
    abs >= 100
      ? Number.isInteger(v)
        ? String(v)
        : v.toFixed(1)
      : abs >= 10
        ? Number.isInteger(v)
          ? String(v)
          : v.toFixed(1)
        : Number.isInteger(v)
          ? String(v)
          : v.toFixed(2).replace(/0$/, '');
  return unit && !core.endsWith(unit) ? `${core}${unit}` : core;
}

interface Scale {
  min: number;
  max: number;
  isLog: boolean;
  pos: (v: number) => number;
  ticks: Array<{ val: number; text: string; at: number }>;
}

function buildNumericScale(
  values: number[],
  domain: [number, number] | undefined,
  isLog: boolean,
  includeZero: boolean,
  pixelStart: number,
  pixelEnd: number,
  targetTicks: number,
  yFormat?: string,
  unit?: string
): Scale {
  const tx = (v: number) => (isLog ? Math.log10(Math.max(1e-9, v)) : v);
  let lo = Infinity;
  let hi = -Infinity;
  for (const v of values) {
    if (!Number.isFinite(v)) continue;
    const tv = tx(v);
    if (tv < lo) lo = tv;
    if (tv > hi) hi = tv;
  }
  if (!Number.isFinite(lo) || !Number.isFinite(hi)) {
    lo = 0;
    hi = 1;
  }
  if (includeZero && !isLog) {
    lo = Math.min(0, lo);
    hi = Math.max(0, hi);
  }
  if (domain) {
    lo = tx(domain[0]);
    hi = tx(domain[1]);
  } else if (isLog) {
    lo = Math.floor(lo);
    hi = Math.ceil(hi);
    if (hi <= lo) hi = lo + 1;
  } else {
    if (Math.abs(hi - lo) < 1e-9) {
      lo -= 1;
      hi += 1;
    }
    const step = niceStep(hi - lo, targetTicks);
    lo = includeZero && lo >= 0 ? 0 : Math.floor(lo / step) * step;
    hi = Math.ceil((hi + (includeZero ? step * 0.15 : 0)) / step) * step;
    if (hi <= lo) hi = lo + step;
  }

  const span = Math.max(1e-9, hi - lo);
  const pos = (v: number) => {
    const t = (tx(v) - lo) / span;
    return pixelStart + t * (pixelEnd - pixelStart);
  };

  const ticks: Array<{ val: number; text: string; at: number }> = [];
  if (isLog) {
    const minExp = Math.ceil(lo);
    const maxExp = Math.floor(hi);
    for (let e = minExp; e <= maxExp; e++) {
      const val = Math.pow(10, e);
      ticks.push({
        val,
        text: e >= 0 && e <= 3 ? String(val) : `10^${e}`,
        at: pos(val),
      });
    }
    if (ticks.length < 2) {
      const v0 = Math.pow(10, lo);
      const v1 = Math.pow(10, hi);
      ticks.push({ val: v0, text: formatTickValue(v0, yFormat, unit), at: pos(v0) });
      ticks.push({ val: v1, text: formatTickValue(v1, yFormat, unit), at: pos(v1) });
    }
  } else {
    const step = niceStep(hi - lo, targetTicks);
    const startVal = Math.ceil((lo - 1e-9) / step) * step;
    let guard = 0;
    for (let v = startVal; v <= hi + step * 1e-4 && guard < 16; v += step, guard++) {
      const cleaned = Math.abs(v) < step * 1e-6 ? 0 : Number(v.toPrecision(10));
      ticks.push({
        val: cleaned,
        text: formatTickValue(cleaned, yFormat, unit),
        at: pos(cleaned),
      });
    }
  }

  return { min: lo, max: hi, isLog, pos, ticks };
}

function rectsCollide(a: Rect, b: Rect, pad = 2): boolean {
  return (
    a.x - pad < b.x + b.width &&
    a.x + a.width + pad > b.x &&
    a.y - pad < b.y + b.height &&
    a.y + a.height + pad > b.y
  );
}

function normalizePlotSeries(p: PlotSpec): { series: SysPlotSeries[]; categories: string[] } {
  if (p.kind === 'bar') {
    const categories = p.bars.map((b) => b.label);
    const series: SysPlotSeries[] = p.bars.map((b, i) => {
      const token = SYS_PLOT_SERIES[i % SYS_PLOT_SERIES.length];
      const role = b.role ?? PLOT_ROLES[i % PLOT_ROLES.length];
      const fill = b.role ? SYS_PLOT_ROLE_COLOR[b.role] : token.fill;
      return {
        index: i,
        name: b.label,
        role,
        fill,
        stroke: SYS_INK_PRIMARY,
        hatch: b.highlight ? 'diag-45-white' : token.hatch,
        marker: 'none',
        hollow: false,
        dash: '',
        connect: false,
        highlight: Boolean(b.highlight),
        points: [{ x: i, y: b.value, error: b.error, label: b.valueLabel }],
      };
    });
    return { series, categories };
  }

  if (p.kind === 'grouped-bar') {
    const series: SysPlotSeries[] = p.series.map((s, i) => {
      const token = SYS_PLOT_SERIES[i % SYS_PLOT_SERIES.length];
      const role = s.role ?? PLOT_ROLES[i % PLOT_ROLES.length];
      const fill = s.role ? SYS_PLOT_ROLE_COLOR[s.role] : token.fill;
      return {
        index: i,
        name: s.name,
        role,
        fill,
        stroke: SYS_INK_PRIMARY,
        hatch: token.hatch,
        marker: 'none',
        hollow: false,
        dash: '',
        connect: false,
        highlight: Boolean(s.highlight),
        points: s.values.map((y, idx) => ({ x: idx, y, error: s.errors?.[idx] })),
      };
    });
    return { series, categories: [...p.categories] };
  }

  // line or scatter
  const categories: string[] = [];
  const catSet = new Set<string>();
  for (const s of p.series) {
    for (const pt of s.points) {
      if (typeof pt.x === 'string' && !catSet.has(pt.x)) {
        catSet.add(pt.x);
        categories.push(pt.x);
      }
    }
  }

  const series: SysPlotSeries[] = p.series.map((s, i) => {
    const token = SYS_PLOT_SERIES[i % SYS_PLOT_SERIES.length];
    const role = s.role ?? PLOT_ROLES[i % PLOT_ROLES.length];
    const stroke = s.role ? SYS_PLOT_ROLE_COLOR[s.role] : token.stroke;
    const fill = s.role ? SYS_PLOT_ROLE_COLOR[s.role] : token.fill;
    return {
      index: i,
      name: s.name,
      role,
      fill,
      stroke,
      hatch: 'solid',
      marker: s.marker ?? token.marker,
      hollow: token.hollow,
      dash: s.style ? edgeStyleDash(s.style) : token.dash,
      connect: s.connect ?? p.kind === 'line',
      highlight: false,
      points: s.points.map((pt) => ({ ...pt })),
    };
  });
  return { series, categories };
}

/**
 * Computes a complete IEEE / USENIX print-safe plot layout with 4-spine box frames
 * (line/scatter), 2-spine L-frames (bar/grouped-bar), dashed #9CA3AF gridlines,
 * 45° diagonal hatching, and zero-overlap labels.
 */
export function layoutSystemsPlot(spec: DiagramSpec): DiagramLayout {
  const p = spec.plot!;
  const isBar = p.kind === 'bar' || p.kind === 'grouped-bar';
  const isGroupedBar = p.kind === 'grouped-bar';
  const horizontal = isBar && p.orientation === 'horizontal';
  const fourSpine = !isBar;
  const showGrid = p.grid ?? true;

  const { series, categories } = normalizePlotSeries(p);
  const categoricalX = isBar || categories.length > 0;

  // Determine canvas dimensions
  const defaultW = p.width ?? (isGroupedBar ? Math.max(460, categories.length * 92 + 120) : 480);
  const defaultH = p.height ?? (horizontal ? Math.max(240, categories.length * 36 + 100) : 290);

  const pad = Math.max(14, Math.min(26, spec.padding ?? 20));
  const titleFontSize = 13.5;
  const subtitleFontSize = 10.5;
  const tickFontSize = 9.5;
  const axisFontSize = 10.5;
  const valueFontSize = 8.8;
  const legendFontSize = 9.5;

  const labels: SysPlotLabel[] = [];

  // Title & subtitle height
  let headerY = pad;
  const titleMetric = spec.title ? measureRichLine(spec.title, titleFontSize, true, 'serif') : null;
  const subMetric = spec.subtitle
    ? measureRichLine(spec.subtitle, subtitleFontSize, false, 'serif')
    : null;
  let headerHeight = 0;
  if (titleMetric) {
    headerHeight += titleMetric.height + 4;
  }
  if (subMetric) {
    headerHeight += subMetric.height + 4;
  }
  if (headerHeight > 0) headerHeight += 8;

  // Measure numeric values for scale bounds
  const yValues: number[] = [];
  const xValues: number[] = [];
  for (const s of series) {
    for (const pt of s.points) {
      yValues.push(pt.y);
      if (pt.error) {
        yValues.push(pt.y + pt.error);
        if (p.yScale !== 'log' || pt.y - pt.error > 0) {
          yValues.push(pt.y - pt.error);
        }
      }
      if (pt.band) {
        yValues.push(pt.band[0], pt.band[1]);
      }
      if (typeof pt.x === 'number') {
        xValues.push(pt.x);
      }
    }
  }
  if (p.baseline) {
    if (p.baseline.axis === 'y') yValues.push(p.baseline.value);
    else xValues.push(p.baseline.value);
  }

  // Estimate legend dimensions when legend is 'top' or 'right'
  const showLegend = p.legend !== 'none' && series.length > 0;
  const legendPos = showLegend ? p.legend : 'none';
  const swatchW = isBar ? 13 : 20;
  const legendItemWidths = series.map(
    (s) => swatchW + 6 + measureRichLine(s.name, legendFontSize, false, 'serif').width + 12
  );
  const topLegendTotalW = legendItemWidths.reduce((a, b) => a + b, 0);
  const maxLegendItemW = Math.max(60, ...legendItemWidths);

  let topLegendH = 0;
  let rightLegendW = 0;
  if (legendPos === 'top') {
    const rows = Math.max(1, Math.ceil(topLegendTotalW / Math.max(240, defaultW - 80)));
    topLegendH = rows * 18 + 14;
  } else if (legendPos === 'right') {
    rightLegendW = Math.min(180, maxLegendItemW + 18);
  }

  const sigHeight = p.significance && p.significance.length > 0 ? p.significance.length * 18 + 12 : 0;

  // Estimate left/bottom margins from tick labels
  const roughValScale = buildNumericScale(
    yValues,
    p.yDomain,
    p.yScale === 'log',
    isBar,
    0,
    100,
    5,
    p.yFormat,
    p.yUnit
  );
  const maxYTickW = horizontal
    ? Math.max(
        36,
        ...categories.map((c) => measureRichLine(c, tickFontSize, false, 'serif').width)
      )
    : Math.max(
        28,
        ...roughValScale.ticks.map((t) => measureRichLine(t.text, tickFontSize, false, 'serif').width)
      );

  const leftMargin = pad + maxYTickW + (p.yLabel ? 26 : 12);
  const rightMargin = pad + rightLegendW + (horizontal && p.showValues ? 42 : 16);
  const topMargin = pad + headerHeight + topLegendH + sigHeight + (p.showValues && !horizontal ? 14 : 6);
  const bottomMargin =
    pad +
    (categoricalX && !horizontal ? 24 : 20) +
    (p.xLabel ? 20 : 4) +
    (spec.caption ? 18 : 0);

  const width = Math.max(
    defaultW,
    leftMargin + rightMargin + 200,
    titleMetric ? titleMetric.width + pad * 2 : 0
  );
  const height = Math.max(defaultH, topMargin + bottomMargin + 130);

  const area: Rect = {
    x: leftMargin,
    y: topMargin,
    width: width - leftMargin - rightMargin,
    height: height - topMargin - bottomMargin,
  };
  const L = area.x;
  const R = area.x + area.width;
  const T = area.y;
  const B = area.y + area.height;

  // Build final scales
  const valScale = buildNumericScale(
    yValues,
    p.yDomain,
    p.yScale === 'log',
    isBar,
    horizontal ? L : B,
    horizontal ? R : T,
    horizontal ? 5 : 5,
    p.yFormat,
    p.yUnit
  );

  const xNumericScale = !categoricalX
    ? buildNumericScale(
        xValues,
        p.xDomain,
        p.xScale === 'log',
        false,
        L,
        R,
        5,
        undefined,
        p.xUnit
      )
    : null;

  const catCount = Math.max(1, categories.length);
  const catSpan = (horizontal ? area.height : area.width) / catCount;
  const catCenter = (idx: number) =>
    (horizontal ? T : L) + catSpan * (idx + 0.5);

  const resolveX = (x: number | string): number => {
    if (horizontal) return valScale.pos(typeof x === 'number' ? x : Number(x) || 0);
    if (typeof x === 'string') {
      const idx = categories.indexOf(x);
      return catCenter(idx >= 0 ? idx : 0);
    }
    if (categoricalX) return catCenter(x);
    return xNumericScale!.pos(x);
  };

  const resolveY = (y: number, xCat?: number | string): number => {
    if (horizontal) {
      if (typeof xCat === 'string') {
        const idx = categories.indexOf(xCat);
        return catCenter(idx >= 0 ? idx : 0);
      }
      return catCenter(typeof xCat === 'number' ? xCat : 0);
    }
    return valScale.pos(y);
  };

  // Title & subtitle labels
  if (spec.title && titleMetric) {
    labels.push({
      kind: 'title',
      text: spec.title,
      x: Math.max(4, (width - titleMetric.width) / 2),
      y: headerY,
      width: titleMetric.width,
      height: titleMetric.height,
      size: titleFontSize,
      bold: true,
      ink: 'axis',
      color: SYS_INK_PRIMARY,
      angle: 0,
      align: 'center',
    });
    headerY += titleMetric.height + 4;
  }
  if (spec.subtitle && subMetric) {
    labels.push({
      kind: 'subtitle',
      text: spec.subtitle,
      x: Math.max(4, (width - subMetric.width) / 2),
      y: headerY,
      width: subMetric.width,
      height: subMetric.height,
      size: subtitleFontSize,
      bold: false,
      ink: 'muted',
      color: SYS_INK_MUTED,
      angle: 0,
      align: 'center',
    });
  }

  // Spines & Ticks & Dashed Gridlines
  const axesPath = fourSpine
    ? `M${fmt(L)} ${fmt(T)} H${fmt(R)} V${fmt(B)} H${fmt(L)} Z`
    : `M${fmt(L)} ${fmt(T)} V${fmt(B)} H${fmt(R)}`;

  const gridSegs: string[] = [];
  const tickSegs: string[] = [];
  const tickLen = 4;

  // Value axis ticks + dashed gridlines
  for (const tk of valScale.ticks) {
    if (horizontal) {
      if (tk.at < L - 0.5 || tk.at > R + 0.5) continue;
      tickSegs.push(`M${fmt(tk.at)} ${fmt(B)} v${tickLen}`);
      if (showGrid && tk.at > L + 1 && tk.at < R - 1) {
        gridSegs.push(`M${fmt(tk.at)} ${fmt(T)} V${fmt(B)}`);
      }
      const m = measureRichLine(tk.text, tickFontSize, false, 'serif');
      labels.push({
        kind: 'tick',
        text: tk.text,
        x: Math.max(2, Math.min(width - m.width - 2, tk.at - m.width / 2)),
        y: B + 6,
        width: m.width,
        height: m.height,
        size: tickFontSize,
        bold: false,
        ink: 'axis',
        color: SYS_INK_PRIMARY,
        angle: 0,
        align: 'center',
      });
    } else {
      if (tk.at < T - 0.5 || tk.at > B + 0.5) continue;
      tickSegs.push(`M${fmt(L - tickLen)} ${fmt(tk.at)} h${tickLen}`);
      if (fourSpine) {
        tickSegs.push(`M${fmt(R - tickLen)} ${fmt(tk.at)} h${tickLen}`);
      }
      if (showGrid && tk.at > T + 1 && tk.at < B - 1) {
        gridSegs.push(`M${fmt(L)} ${fmt(tk.at)} H${fmt(R)}`);
      }
      const m = measureRichLine(tk.text, tickFontSize, false, 'serif');
      labels.push({
        kind: 'tick',
        text: tk.text,
        x: Math.max(2, L - tickLen - 4 - m.width),
        y: tk.at - m.height / 2,
        width: m.width,
        height: m.height,
        size: tickFontSize,
        bold: false,
        ink: 'axis',
        color: SYS_INK_PRIMARY,
        angle: 0,
        align: 'right',
      });
    }
  }

  // Category or numeric X ticks
  if (categoricalX) {
    categories.forEach((cat, idx) => {
      const c = catCenter(idx);
      const m = measureRichLine(cat, tickFontSize, false, 'serif');
      if (horizontal) {
        tickSegs.push(`M${fmt(L - tickLen)} ${fmt(c)} h${tickLen}`);
        labels.push({
          kind: 'tick',
          text: cat,
          x: Math.max(2, L - tickLen - 5 - m.width),
          y: c - m.height / 2,
          width: m.width,
          height: m.height,
          size: tickFontSize,
          bold: false,
          ink: 'axis',
          color: SYS_INK_PRIMARY,
          angle: 0,
          align: 'right',
        });
      } else {
        tickSegs.push(`M${fmt(c)} ${fmt(B)} v${tickLen}`);
        labels.push({
          kind: 'tick',
          text: cat,
          x: Math.max(2, Math.min(width - m.width - 2, c - m.width / 2)),
          y: B + 6,
          width: m.width,
          height: m.height,
          size: tickFontSize,
          bold: false,
          ink: 'axis',
          color: SYS_INK_PRIMARY,
          angle: 0,
          align: 'center',
        });
      }
    });
  } else if (xNumericScale) {
    for (const tk of xNumericScale.ticks) {
      if (tk.at < L - 0.5 || tk.at > R + 0.5) continue;
      tickSegs.push(`M${fmt(tk.at)} ${fmt(B)} v${tickLen}`);
      if (fourSpine) {
        tickSegs.push(`M${fmt(tk.at)} ${fmt(T)} v${tickLen}`);
      }
      if (showGrid && tk.at > L + 1 && tk.at < R - 1) {
        gridSegs.push(`M${fmt(tk.at)} ${fmt(T)} V${fmt(B)}`);
      }
      const m = measureRichLine(tk.text, tickFontSize, false, 'serif');
      labels.push({
        kind: 'tick',
        text: tk.text,
        x: Math.max(2, Math.min(width - m.width - 2, tk.at - m.width / 2)),
        y: B + 6,
        width: m.width,
        height: m.height,
        size: tickFontSize,
        bold: false,
        ink: 'axis',
        color: SYS_INK_PRIMARY,
        angle: 0,
        align: 'center',
      });
    }
  }

  // Axis Titles
  if (p.xLabel) {
    const m = measureRichLine(p.xLabel, axisFontSize, true, 'serif');
    labels.push({
      kind: 'axis',
      text: p.xLabel,
      x: Math.max(4, Math.min(width - m.width - 4, L + area.width / 2 - m.width / 2)),
      y: Math.min(height - m.height - 4, B + 22),
      width: m.width,
      height: m.height,
      size: axisFontSize,
      bold: true,
      ink: 'axis',
      color: SYS_INK_PRIMARY,
      angle: 0,
      align: 'center',
    });
  }
  if (p.yLabel) {
    const m = measureRichLine(p.yLabel, axisFontSize, true, 'serif');
    const cy = T + area.height / 2;
    const cx = Math.max(12, pad - 4 + m.height / 2);
    labels.push({
      kind: 'axis',
      text: p.yLabel,
      x: Math.max(2, cx - m.height / 2),
      y: Math.max(2, cy - m.width / 2),
      width: m.height,
      height: Math.min(area.height, m.width),
      size: axisFontSize,
      bold: true,
      ink: 'axis',
      color: SYS_INK_PRIMARY,
      angle: -90,
      align: 'center',
    });
  }

  // Bars, Traces, Symbols, Error Bars
  const bars: SysPlotBar[] = [];
  const traces: SysPlotTrace[] = [];
  const symbols: SysPlotSymbol[] = [];
  const errorStemSegs: string[] = [];
  const errorCapSegs: string[] = [];
  const placedFloatLabels: Rect[] = [];

  const tryPlaceFloatLabel = (
    kind: 'value' | 'point' | 'annotation',
    text: string,
    cx: number,
    cy: number,
    size: number,
    bold: boolean,
    color: string,
    ink: SemanticRole | 'axis' | 'muted',
    offsets: Array<[number, number]>
  ) => {
    const m = measureRichLine(text, size, bold, 'sans');
    for (const [dx, dy] of offsets) {
      const rect: Rect = {
        x: Math.max(2, Math.min(width - m.width - 2, cx + dx - m.width / 2)),
        y: Math.max(2, Math.min(height - m.height - 2, cy + dy - m.height / 2)),
        width: m.width,
        height: m.height,
      };
      if (!placedFloatLabels.some((prev) => rectsCollide(rect, prev, 1.5))) {
        placedFloatLabels.push(rect);
        labels.push({
          kind,
          text,
          ...rect,
          size,
          bold,
          ink,
          color,
          angle: 0,
          align: 'center',
        });
        return;
      }
    }
  };

  if (isBar) {
    const clampedZero =
      p.yScale === 'log'
        ? Math.pow(10, valScale.min)
        : Math.max(valScale.min, Math.min(valScale.max, 0));
    const zeroPos = valScale.pos(clampedZero);
    const nSeries = p.kind === 'grouped-bar' ? series.length : 1;
    const groupRatio = p.kind === 'grouped-bar' ? 0.76 : 0.56;
    const innerGap = nSeries > 1 ? 3 : 0;
    const slotW = (catSpan * groupRatio - innerGap * (nSeries - 1)) / nSeries;
    const barThick = Math.max(8, Math.min(horizontal ? 32 : 48, slotW));
    const totalGroupThick = barThick * nSeries + innerGap * (nSeries - 1);

    let barGlobalIdx = 0;
    const catTopY = new Map<string, number>();

    for (let sIdx = 0; sIdx < series.length; sIdx++) {
      const s = series[sIdx];
      for (const pt of s.points) {
        const cIdx = typeof pt.x === 'number' ? pt.x : 0;
        const slotIdx = p.kind === 'grouped-bar' ? sIdx : 0;
        const baseOffset = catCenter(cIdx) - totalGroupThick / 2 + slotIdx * (barThick + innerGap);
        const valPos = valScale.pos(pt.y);

        let barRect: Rect;
        let reverse = false;
        if (horizontal) {
          const x0 = Math.min(zeroPos, valPos);
          const w = Math.max(1.5, Math.abs(valPos - zeroPos));
          reverse = valPos < zeroPos;
          barRect = { x: x0, y: baseOffset, width: w, height: barThick };
        } else {
          const y0 = Math.min(zeroPos, valPos);
          const h = Math.max(1.5, Math.abs(zeroPos - valPos));
          reverse = valPos > zeroPos;
          barRect = { x: baseOffset, y: y0, width: barThick, height: h };
        }

        bars.push({
          ...barRect,
          index: barGlobalIdx++,
          seriesIndex: sIdx,
          categoryIndex: cIdx,
          fill: s.fill,
          stroke: s.stroke,
          hatch: s.hatch,
          highlight: s.highlight,
          reverse,
        });

        const catKey = categories[cIdx] ?? String(cIdx);
        const peakY = barRect.y - (pt.error ? Math.abs(valScale.pos(pt.y + pt.error) - valPos) : 0);
        catTopY.set(catKey, Math.min(catTopY.get(catKey) ?? B, peakY));

        // Error bars
        if (pt.error && pt.error > 0) {
          const loVal = p.yScale === 'log' ? Math.max(1e-6, pt.y - pt.error) : pt.y - pt.error;
          const hiVal = pt.y + pt.error;
          const pLo = valScale.pos(loVal);
          const pHi = valScale.pos(hiVal);
          const cap = Math.min(5, barThick * 0.28);
          if (horizontal) {
            const cy = barRect.y + barRect.height / 2;
            errorStemSegs.push(`M${fmt(pLo)} ${fmt(cy)} H${fmt(pHi)}`);
            errorCapSegs.push(
              `M${fmt(pLo)} ${fmt(cy - cap)} V${fmt(cy + cap)} M${fmt(pHi)} ${fmt(cy - cap)} V${fmt(cy + cap)}`
            );
          } else {
            const cx = barRect.x + barRect.width / 2;
            errorStemSegs.push(`M${fmt(cx)} ${fmt(pLo)} V${fmt(pHi)}`);
            errorCapSegs.push(
              `M${fmt(cx - cap)} ${fmt(pLo)} H${fmt(cx + cap)} M${fmt(cx - cap)} ${fmt(pHi)} H${fmt(cx + cap)}`
            );
          }
        }

        // Exact numeric value labels on bar tops
        if (p.showValues) {
          const txt = pt.label ?? formatBarValue(pt.y, p.yFormat, p.yUnit);
          if (horizontal) {
            const tipX = reverse ? barRect.x - 16 : barRect.x + barRect.width + 18;
            const tipY = barRect.y + barRect.height / 2;
            tryPlaceFloatLabel('value', txt, tipX, tipY, valueFontSize, true, SYS_INK_PRIMARY, 'axis', [
              [0, 0],
              [6, 0],
            ]);
          } else {
            const errShift = pt.error ? Math.abs(valScale.pos(pt.y + pt.error) - valPos) + 4 : 0;
            const tipX = barRect.x + barRect.width / 2;
            const tipY = (reverse ? barRect.y + barRect.height + 9 : barRect.y - 8 - errShift);
            tryPlaceFloatLabel('value', txt, tipX, tipY, valueFontSize, true, SYS_INK_PRIMARY, 'axis', [
              [0, 0],
              [0, -10],
              [0, -19],
            ]);
          }
        }
      }
    }

    // Significance brackets
    const sigItems: SysPlotSignificance[] = [];
    if (p.significance && !horizontal) {
      p.significance.forEach((sig, sIdx) => {
        const i1 = categories.indexOf(sig.from);
        const i2 = categories.indexOf(sig.to);
        if (i1 < 0 || i2 < 0) return;
        const x1 = catCenter(Math.min(i1, i2));
        const x2 = catCenter(Math.max(i1, i2));
        const y = T - 10 - sIdx * 16;
        sigItems.push({
          x1,
          x2,
          y,
          tickH: 5,
          label: sig.label,
          labelX: (x1 + x2) / 2,
          labelY: y - 5,
        });
      });
    }

    // Reference baseline
    let reference: { path: string; dash: string } | undefined;
    if (p.baseline) {
      const bPos = valScale.pos(p.baseline.value);
      const bPath = horizontal
        ? `M${fmt(bPos)} ${fmt(T)} V${fmt(B)}`
        : `M${fmt(L)} ${fmt(bPos)} H${fmt(R)}`;
      reference = {
        path: bPath,
        dash: p.baseline.style === 'dotted' ? '2 2.5' : '5 3.5',
      };
      if (p.baseline.label) {
        const m = measureRichLine(p.baseline.label, 8.8, false, 'serif');
        labels.push({
          kind: 'baseline',
          text: p.baseline.label,
          x: horizontal ? Math.min(R - m.width - 2, bPos + 4) : Math.max(L + 4, R - m.width - 4),
          y: horizontal ? T + 4 : Math.max(T + 2, bPos - m.height - 3),
          width: m.width,
          height: m.height,
          size: 8.8,
          bold: false,
          ink: 'muted',
          color: SYS_INK_MUTED,
          angle: 0,
          align: horizontal ? 'left' : 'right',
        });
      }
    }

    // Annotations
    for (const ann of p.annotations ?? []) {
      const ax = resolveX(ann.x);
      const ay = resolveY(ann.y, ann.x);
      tryPlaceFloatLabel(
        'annotation',
        ann.text,
        ax + (ann.dx ?? 0),
        ay + (ann.dy ?? -12),
        9,
        true,
        ann.role ? SYS_PLOT_ROLE_COLOR[ann.role] : SYS_INK_PRIMARY,
        ann.role ?? 'axis',
        [
          [0, 0],
          [0, -12],
          [14, -12],
          [-14, -12],
        ]
      );
    }

    // Build legend entries + sharp 0px legend frame
    const { legendBox, legendEntries } = buildLegendLayout(
      legendPos,
      series,
      area,
      pad,
      headerHeight,
      true,
      legendFontSize,
      width
    );

    const sysPlot: SystemsPlotData = {
      area,
      horizontal,
      isBar,
      isGroupedBar,
      fourSpine,
      showGrid,
      series,
      labels,
      gridPath: gridSegs.join(' '),
      axesPath,
      ticksPath: tickSegs.join(' '),
      traces,
      bars,
      symbols,
      errorStems: errorStemSegs.join(' '),
      errorCaps: errorCapSegs.join(' '),
      reference,
      legendBox,
      legendEntries,
      significance: sigItems,
    };

    return finalizePlotLayout(spec, width, height, headerHeight, sysPlot);
  }

  // Line / Scatter plots
  for (let sIdx = 0; sIdx < series.length; sIdx++) {
    const s = series[sIdx];
    const coords = s.points.map((pt) => ({
      pt,
      x: resolveX(pt.x),
      y: resolveY(pt.y, pt.x),
    }));

    const lineCmds: string[] = [];
    if (s.connect && coords.length >= 2) {
      coords.forEach((c, idx) => {
        lineCmds.push(`${idx === 0 ? 'M' : 'L'}${fmt(c.x)} ${fmt(c.y)}`);
      });
    }

    // Confidence bands
    const bands: string[] = [];
    const bandCoords = coords.filter((c) => c.pt.band);
    if (bandCoords.length >= 2) {
      const upper = bandCoords
        .map((c, idx) => `${idx === 0 ? 'M' : 'L'}${fmt(c.x)} ${fmt(valScale.pos(c.pt.band![1]))}`)
        .join(' ');
      const lower = [...bandCoords]
        .reverse()
        .map((c) => `L${fmt(c.x)} ${fmt(valScale.pos(c.pt.band![0]))}`)
        .join(' ');
      bands.push(`${upper} ${lower} Z`);
    }

    traces.push({
      index: sIdx,
      seriesIndex: sIdx,
      stroke: s.stroke,
      dash: s.dash,
      line: lineCmds.join(' '),
      bands,
      bandFill: s.fill,
    });

    for (const c of coords) {
      if (s.marker !== 'none') {
        symbols.push({
          x: c.x,
          y: c.y,
          index: sIdx,
          seriesIndex: sIdx,
          radius: c.pt.size ? Math.min(8, Math.max(2.5, c.pt.size)) : c.pt.highlight ? 4.8 : 3.6,
          marker: s.marker,
          fill: s.fill,
          stroke: s.stroke,
          hollow: s.hollow,
          highlight: Boolean(c.pt.highlight),
        });
      }

      if (c.pt.error && c.pt.error > 0) {
        const loVal = p.yScale === 'log' ? Math.max(1e-6, c.pt.y - c.pt.error) : c.pt.y - c.pt.error;
        const hiVal = c.pt.y + c.pt.error;
        const pLo = valScale.pos(loVal);
        const pHi = valScale.pos(hiVal);
        const cap = 3.5;
        errorStemSegs.push(`M${fmt(c.x)} ${fmt(pLo)} V${fmt(pHi)}`);
        errorCapSegs.push(
          `M${fmt(c.x - cap)} ${fmt(pLo)} H${fmt(c.x + cap)} M${fmt(c.x - cap)} ${fmt(pHi)} H${fmt(c.x + cap)}`
        );
      }

      if (c.pt.label) {
        tryPlaceFloatLabel('point', c.pt.label, c.x, c.y - 11, 8.8, false, s.stroke, s.role, [
          [0, 0],
          [12, -8],
          [-12, -8],
          [0, 14],
          [16, 6],
        ]);
      }
    }
  }

  // Reference baseline
  let reference: { path: string; dash: string } | undefined;
  if (p.baseline) {
    const isX = p.baseline.axis === 'x';
    const bPos = isX && xNumericScale ? xNumericScale.pos(p.baseline.value) : valScale.pos(p.baseline.value);
    const bPath = isX
      ? `M${fmt(bPos)} ${fmt(T)} V${fmt(B)}`
      : `M${fmt(L)} ${fmt(bPos)} H${fmt(R)}`;
    reference = {
      path: bPath,
      dash: p.baseline.style === 'dotted' ? '2 2.5' : '5 3.5',
    };
    if (p.baseline.label) {
      const m = measureRichLine(p.baseline.label, 8.8, false, 'serif');
      labels.push({
        kind: 'baseline',
        text: p.baseline.label,
        x: isX ? Math.min(R - m.width - 4, bPos + 4) : Math.max(L + 4, R - m.width - 5),
        y: isX ? T + 4 : Math.max(T + 3, bPos - m.height - 3),
        width: m.width,
        height: m.height,
        size: 8.8,
        bold: false,
        ink: 'muted',
        color: SYS_INK_MUTED,
        angle: 0,
        align: isX ? 'left' : 'right',
      });
    }
  }

  // Annotations
  for (const ann of p.annotations ?? []) {
    const ax = resolveX(ann.x);
    const ay = resolveY(ann.y, ann.x);
    tryPlaceFloatLabel(
      'annotation',
      ann.text,
      ax + (ann.dx ?? 0),
      ay + (ann.dy ?? -13),
      9,
      true,
      ann.role ? SYS_PLOT_ROLE_COLOR[ann.role] : SYS_INK_PRIMARY,
      ann.role ?? 'axis',
      [
        [0, 0],
        [0, -12],
        [14, -10],
        [-14, -10],
        [0, 14],
      ]
    );
  }

  const { legendBox, legendEntries } = buildLegendLayout(
    legendPos,
    series,
    area,
    pad,
    headerHeight,
    false,
    legendFontSize,
    width
  );

  const sysPlot: SystemsPlotData = {
    area,
    horizontal,
    isBar,
    isGroupedBar,
    fourSpine,
    showGrid,
    series,
    labels,
    gridPath: gridSegs.join(' '),
    axesPath,
    ticksPath: tickSegs.join(' '),
    traces,
    bars,
    symbols,
    errorStems: errorStemSegs.join(' '),
    errorCaps: errorCapSegs.join(' '),
    reference,
    legendBox,
    legendEntries,
    significance: [],
  };

  return finalizePlotLayout(spec, width, height, headerHeight, sysPlot);
}

function buildLegendLayout(
  legendPos: 'top' | 'right' | 'inside-tr' | 'inside-tl' | 'inside-br' | 'inside-bl' | 'none',
  series: SysPlotSeries[],
  area: Rect,
  pad: number,
  headerHeight: number,
  isBar: boolean,
  fontSize: number,
  canvasWidth: number
): { legendBox?: Rect; legendEntries: SysPlotLegendEntry[] } {
  if (legendPos === 'none' || series.length === 0) {
    return { legendEntries: [] };
  }

  const swatchW = isBar ? 13 : 20;
  const rowH = 16;
  const boxPadX = 8;
  const boxPadY = 5;
  const itemGap = 12;

  const measured = series.map((s) => ({
    s,
    labelW: measureRichLine(s.name, fontSize, false, 'serif').width,
  }));

  if (legendPos === 'top') {
    const maxRowW = Math.max(200, canvasWidth - pad * 2 - 16);
    const rows: Array<typeof measured> = [[]];
    let curW = 0;
    for (const item of measured) {
      const iw = swatchW + 5 + item.labelW;
      if (rows[rows.length - 1].length > 0 && curW + itemGap + iw > maxRowW) {
        rows.push([item]);
        curW = iw;
      } else {
        rows[rows.length - 1].push(item);
        curW = rows[rows.length - 1].length === 1 ? iw : curW + itemGap + iw;
      }
    }
    const rowWidths = rows.map((r) =>
      r.reduce((acc, it, idx) => acc + (idx > 0 ? itemGap : 0) + swatchW + 5 + it.labelW, 0)
    );
    const boxW = Math.max(...rowWidths) + boxPadX * 2;
    const boxH = rows.length * rowH + boxPadY * 2;
    const boxX = Math.max(4, area.x + (area.width - boxW) / 2);
    const boxY = Math.max(4, pad + headerHeight);

    const entries: SysPlotLegendEntry[] = [];
    rows.forEach((row, rIdx) => {
      let cx = boxX + (boxW - rowWidths[rIdx]) / 2;
      const cy = boxY + boxPadY + rIdx * rowH + rowH / 2;
      for (const it of row) {
        entries.push({
          seriesIndex: it.s.index,
          name: it.s.name,
          x: cx,
          y: cy,
          swatchX: cx,
          swatchY: cy,
          labelX: cx + swatchW + 5,
          labelY: cy,
          fill: it.s.fill,
          stroke: it.s.stroke,
          hatch: it.s.hatch,
          dash: it.s.dash,
          marker: it.s.marker,
          hollow: it.s.hollow,
          isBar,
        });
        cx += swatchW + 5 + it.labelW + itemGap;
      }
    });

    return {
      legendBox: { x: boxX, y: boxY, width: boxW, height: boxH },
      legendEntries: entries,
    };
  }

  // Vertical stack (right or inside-*)
  const maxW = Math.max(...measured.map((it) => swatchW + 5 + it.labelW));
  const boxW = maxW + boxPadX * 2;
  const boxH = measured.length * rowH + boxPadY * 2;

  let boxX = area.x + area.width + 10;
  let boxY = area.y;
  if (legendPos === 'inside-tr') {
    boxX = area.x + area.width - boxW - 8;
    boxY = area.y + 8;
  } else if (legendPos === 'inside-tl') {
    boxX = area.x + 8;
    boxY = area.y + 8;
  } else if (legendPos === 'inside-br') {
    boxX = area.x + area.width - boxW - 8;
    boxY = area.y + area.height - boxH - 8;
  } else if (legendPos === 'inside-bl') {
    boxX = area.x + 8;
    boxY = area.y + area.height - boxH - 8;
  }

  const entries: SysPlotLegendEntry[] = measured.map((it, idx) => {
    const cy = boxY + boxPadY + idx * rowH + rowH / 2;
    const sx = boxX + boxPadX;
    return {
      seriesIndex: it.s.index,
      name: it.s.name,
      x: sx,
      y: cy,
      swatchX: sx,
      swatchY: cy,
      labelX: sx + swatchW + 5,
      labelY: cy,
      fill: it.s.fill,
      stroke: it.s.stroke,
      hatch: it.s.hatch,
      dash: it.s.dash,
      marker: it.s.marker,
      hollow: it.s.hollow,
      isBar,
    };
  });

  return {
    legendBox: { x: boxX, y: boxY, width: boxW, height: boxH },
    legendEntries: entries,
  };
}

function finalizePlotLayout(
  spec: DiagramSpec,
  width: number,
  height: number,
  headerHeight: number,
  sysPlot: SystemsPlotData
): DiagramLayout {
  // Mirror compatible ComputedPlotLayout summary without importing src/core/plot
  const compatPlot = {
    area: sysPlot.area,
    horizontal: sysPlot.horizontal,
    isBar: sysPlot.isBar,
    gridExplicit: spec.plot?.grid,
    series: sysPlot.series.map((s) => ({
      name: s.name,
      role: s.role,
      marker: s.marker,
      dash: s.dash,
      connect: s.connect,
      highlight: s.highlight,
      points: s.points,
    })),
    labels: sysPlot.labels.map((l) => ({
      x: l.x,
      y: l.y,
      width: l.width,
      height: l.height,
      kind: l.kind,
      text: l.text,
      size: l.size,
      bold: l.bold,
      ink: l.ink,
      angle: l.angle,
    })),
    grid: sysPlot.gridPath,
    axes: sysPlot.axesPath,
    traces: sysPlot.traces.map((t) => ({
      index: t.index,
      line: t.line,
      bands: t.bands,
    })),
    bars: sysPlot.bars.map((b) => ({
      x: b.x,
      y: b.y,
      width: b.width,
      height: b.height,
      index: b.seriesIndex,
      highlight: b.highlight,
      reverse: b.reverse,
    })),
    symbols: sysPlot.symbols.map((s) => ({
      x: s.x,
      y: s.y,
      index: s.seriesIndex,
      radius: s.radius,
      highlight: s.highlight,
    })),
    errors: [sysPlot.errorStems, sysPlot.errorCaps].filter(Boolean).join(' '),
    errorStems: sysPlot.errorStems,
    errorCaps: sysPlot.errorCaps,
    reference: sysPlot.reference,
    legendBox: sysPlot.legendBox,
  };

  return {
    system: 'systems-blueprint',
    systemData: { sysPlot },
    plot: compatPlot,
    spec,
    width,
    height,
    offsetX: 0,
    offsetY: 0,
    headerHeight,
    nodes: [],
    groups: [],
    edges: [],
    nodeMap: new Map(),
    groupMap: new Map(),
  };
}

function buildHatchPatternDef(
  patternId: string,
  baseFill: string,
  hatch: SystemsHatchKind
): string {
  switch (hatch) {
    case 'diag-45-white':
      return `<pattern id="${escapeXml(patternId)}" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="6" height="6" fill="${baseFill}"/><line x1="0" y1="0" x2="0" y2="6" stroke="#FFFFFF" stroke-width="1.35"/></pattern>`;
    case 'diag-135-white':
      return `<pattern id="${escapeXml(patternId)}" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(135)"><rect width="6" height="6" fill="${baseFill}"/><line x1="0" y1="0" x2="0" y2="6" stroke="#FFFFFF" stroke-width="1.35"/></pattern>`;
    case 'cross-white':
      return `<pattern id="${escapeXml(patternId)}" width="7" height="7" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="7" height="7" fill="${baseFill}"/><line x1="0" y1="0" x2="0" y2="7" stroke="#FFFFFF" stroke-width="1.05"/><line x1="0" y1="0" x2="7" y2="0" stroke="#FFFFFF" stroke-width="1.05"/></pattern>`;
    case 'diag-45-dark':
      return `<pattern id="${escapeXml(patternId)}" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="6" height="6" fill="${baseFill}"/><line x1="0" y1="0" x2="0" y2="6" stroke="#000000" stroke-width="0.95" stroke-opacity="0.45"/></pattern>`;
    case 'horiz-white':
      return `<pattern id="${escapeXml(patternId)}" width="6" height="5" patternUnits="userSpaceOnUse"><rect width="6" height="5" fill="${baseFill}"/><line x1="0" y1="2.5" x2="6" y2="2.5" stroke="#FFFFFF" stroke-width="1.2"/></pattern>`;
    case 'dots-white':
      return `<pattern id="${escapeXml(patternId)}" width="6" height="6" patternUnits="userSpaceOnUse"><rect width="6" height="6" fill="${baseFill}"/><circle cx="3" cy="3" r="1.15" fill="#FFFFFF"/></pattern>`;
    case 'diag-135-dark':
      return `<pattern id="${escapeXml(patternId)}" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(135)"><rect width="6" height="6" fill="${baseFill}"/><line x1="0" y1="0" x2="0" y2="6" stroke="#000000" stroke-width="0.95" stroke-opacity="0.45"/></pattern>`;
    default:
      return '';
  }
}

function renderMarkerGlyph(
  x: number,
  y: number,
  r: number,
  marker: MarkerShape,
  fill: string,
  stroke: string,
  hollow: boolean
): string {
  const actualFill = hollow ? '#FFFFFF' : fill;
  const sw = hollow ? 1.55 : 0.9;
  const strokeColor = hollow ? stroke : SYS_INK_PRIMARY;

  if (marker === 'circle') {
    return `<circle cx="${fmt(x)}" cy="${fmt(y)}" r="${fmt(r)}" fill="${actualFill}" stroke="${strokeColor}" stroke-width="${sw}"/>`;
  }
  if (marker === 'square') {
    const s = r * 1.75;
    return `<rect x="${fmt(x - s / 2)}" y="${fmt(y - s / 2)}" width="${fmt(s)}" height="${fmt(s)}" fill="${actualFill}" stroke="${strokeColor}" stroke-width="${sw}"/>`;
  }
  if (marker === 'triangle') {
    const h = r * 1.25;
    const pts = `${fmt(x)},${fmt(y - h)} ${fmt(x + h)},${fmt(y + h * 0.8)} ${fmt(x - h)},${fmt(y + h * 0.8)}`;
    return `<polygon points="${pts}" fill="${actualFill}" stroke="${strokeColor}" stroke-width="${sw}"/>`;
  }
  if (marker === 'diamond') {
    const d = r * 1.28;
    const pts = `${fmt(x)},${fmt(y - d)} ${fmt(x + d)},${fmt(y)} ${fmt(x)},${fmt(y + d)} ${fmt(x - d)},${fmt(y)}`;
    return `<polygon points="${pts}" fill="${actualFill}" stroke="${strokeColor}" stroke-width="${sw}"/>`;
  }
  return '';
}

/**
 * Renders the IEEE / USENIX print-safe plot into pure SVG 1.1 `<defs>` + body markup.
 */
export function renderSystemsPlotBody(
  layout: DiagramLayout,
  opts?: SystemRenderOptions
): { defs: string; body: string } {
  const sysPlot = layout.systemData?.sysPlot as SystemsPlotData | undefined;
  if (!sysPlot) return { defs: '', body: '' };

  const idPrefix = opts?.idPrefix ?? 'sys-';
  const defsParts: string[] = [];
  const bodyParts: string[] = [];

  // Register SVG 45° diagonal hatching patterns for every hatched bar series
  const hatchMap = new Map<string, string>();
  const ensureHatchFill = (seriesIdx: number, fill: string, hatch: SystemsHatchKind): string => {
    if (hatch === 'solid') return fill;
    const key = `${seriesIdx}:${fill}:${hatch}`;
    let pid = hatchMap.get(key);
    if (!pid) {
      pid = `${idPrefix}hatch-${seriesIdx}-${hatch}`;
      hatchMap.set(key, pid);
      defsParts.push(buildHatchPatternDef(pid, fill, hatch));
    }
    return `url(#${pid})`;
  };

  // Canvas background
  if (!opts?.transparent) {
    bodyParts.push(
      `<rect x="0" y="0" width="${fmt(layout.width)}" height="${fmt(layout.height)}" fill="${SYS_CANVAS_BG}"/>`
    );
  }

  // Plot area white background
  bodyParts.push(
    `<rect x="${fmt(sysPlot.area.x)}" y="${fmt(sysPlot.area.y)}" width="${fmt(sysPlot.area.width)}" height="${fmt(sysPlot.area.height)}" fill="${SYS_CANVAS_BG}"/>`
  );

  // Dashed #9CA3AF gridlines
  if (sysPlot.gridPath) {
    bodyParts.push(
      `<path d="${sysPlot.gridPath}" fill="none" stroke="#9CA3AF" stroke-width="0.65" stroke-dasharray="2.5 2.5" stroke-opacity="0.75"/>`
    );
  }

  // Confidence bands (behind lines)
  for (const tr of sysPlot.traces) {
    for (const band of tr.bands) {
      bodyParts.push(
        `<path d="${band}" fill="${tr.bandFill}" fill-opacity="0.16" stroke="none"/>`
      );
    }
  }

  // Reference baseline
  if (sysPlot.reference) {
    bodyParts.push(
      `<path d="${sysPlot.reference.path}" fill="none" stroke="#4B5563" stroke-width="1" stroke-dasharray="${sysPlot.reference.dash}"/>`
    );
  }

  // Bars with true SVG hatching + crisp 0.9px #000000 outlines
  for (const bar of sysPlot.bars) {
    const barFill = ensureHatchFill(bar.seriesIndex, bar.fill, bar.hatch);
    bodyParts.push(
      `<rect x="${fmt(bar.x)}" y="${fmt(bar.y)}" width="${fmt(bar.width)}" height="${fmt(bar.height)}" fill="${barFill}" stroke="${SYS_INK_PRIMARY}" stroke-width="0.9"/>`
    );
  }

  // Line traces
  for (const tr of sysPlot.traces) {
    if (!tr.line) continue;
    const dashAttr = tr.dash ? ` stroke-dasharray="${tr.dash}"` : '';
    bodyParts.push(
      `<path d="${tr.line}" fill="none" stroke="${tr.stroke}" stroke-width="1.65" stroke-linejoin="miter"${dashAttr}/>`
    );
  }

  // Error bars
  if (sysPlot.errorStems) {
    bodyParts.push(
      `<path d="${sysPlot.errorStems}" fill="none" stroke="${SYS_INK_PRIMARY}" stroke-width="0.95"/>`
    );
  }
  if (sysPlot.errorCaps) {
    bodyParts.push(
      `<path d="${sysPlot.errorCaps}" fill="none" stroke="${SYS_INK_PRIMARY}" stroke-width="0.95"/>`
    );
  }

  // Hollow & filled markers
  for (const sym of sysPlot.symbols) {
    bodyParts.push(
      renderMarkerGlyph(sym.x, sym.y, sym.radius, sym.marker, sym.fill, sym.stroke, sym.hollow)
    );
  }

  // 4-spine closed box frame (line/scatter) or 2-spine L-frame (bars) + ticks
  bodyParts.push(
    `<path d="${sysPlot.axesPath}" fill="none" stroke="${SYS_INK_PRIMARY}" stroke-width="0.95"/>`
  );
  if (sysPlot.ticksPath) {
    bodyParts.push(
      `<path d="${sysPlot.ticksPath}" fill="none" stroke="${SYS_INK_PRIMARY}" stroke-width="0.85"/>`
    );
  }

  // Significance brackets
  for (const sig of sysPlot.significance) {
    bodyParts.push(
      `<path d="M${fmt(sig.x1)} ${fmt(sig.y + sig.tickH)} V${fmt(sig.y)} H${fmt(sig.x2)} V${fmt(sig.y + sig.tickH)}" fill="none" stroke="${SYS_INK_PRIMARY}" stroke-width="0.85"/>`
    );
    bodyParts.push(
      renderRichLineSvg(sig.label, sig.labelX, sig.labelY, {
        fontSize: 8.8,
        fontFamily: SYS_SANS_FONT,
        fontWeight: 700,
        fill: SYS_INK_PRIMARY,
        align: 'center',
      })
    );
  }

  // Sharp 0px framed legend (#FFFFFF fill, #000000 0.8px border)
  if (sysPlot.legendBox && sysPlot.legendEntries.length > 0) {
    const lb = sysPlot.legendBox;
    bodyParts.push(
      `<rect x="${fmt(lb.x)}" y="${fmt(lb.y)}" width="${fmt(lb.width)}" height="${fmt(lb.height)}" fill="#FFFFFF" stroke="${SYS_INK_PRIMARY}" stroke-width="0.8"/>`
    );
    for (const entry of sysPlot.legendEntries) {
      if (entry.isBar) {
        const swatchFill = ensureHatchFill(entry.seriesIndex, entry.fill, entry.hatch);
        bodyParts.push(
          `<rect x="${fmt(entry.swatchX)}" y="${fmt(entry.swatchY - 4.5)}" width="12" height="9" fill="${swatchFill}" stroke="${SYS_INK_PRIMARY}" stroke-width="0.75"/>`
        );
      } else {
        const dashAttr = entry.dash ? ` stroke-dasharray="${entry.dash}"` : '';
        bodyParts.push(
          `<line x1="${fmt(entry.swatchX)}" y1="${fmt(entry.swatchY)}" x2="${fmt(entry.swatchX + 19)}" y2="${fmt(entry.swatchY)}" stroke="${entry.stroke}" stroke-width="1.5"${dashAttr}/>`
        );
        if (entry.marker !== 'none') {
          bodyParts.push(
            renderMarkerGlyph(
              entry.swatchX + 9.5,
              entry.swatchY,
              3.1,
              entry.marker,
              entry.fill,
              entry.stroke,
              entry.hollow
            )
          );
        }
      }
      bodyParts.push(
        renderRichLineSvg(entry.name, entry.labelX, entry.labelY, {
          fontSize: 9.5,
          fontFamily: SYS_SERIF_FONT,
          fontWeight: 400,
          fill: SYS_INK_PRIMARY,
          align: 'left',
        })
      );
    }
  }

  // Labels (ticks, axis titles, value labels, annotations, title/subtitle)
  for (const lbl of sysPlot.labels) {
    const fontFamily = lbl.kind === 'value' ? SYS_SANS_FONT : SYS_SERIF_FONT;
    const cx = lbl.x + lbl.width / 2;
    const cy = lbl.y + lbl.height / 2;
    if (lbl.angle !== 0) {
      const inner = renderRichLineSvg(lbl.text, 0, 0, {
        fontSize: lbl.size,
        fontFamily,
        fontWeight: lbl.bold ? 700 : 400,
        fill: lbl.color,
        align: 'center',
      });
      bodyParts.push(`<g transform="translate(${fmt(cx)}, ${fmt(cy)}) rotate(${lbl.angle})">${inner}</g>`);
    } else if (lbl.align === 'right') {
      bodyParts.push(
        renderRichLineSvg(lbl.text, lbl.x + lbl.width, cy, {
          fontSize: lbl.size,
          fontFamily,
          fontWeight: lbl.bold ? 700 : 400,
          fill: lbl.color,
          align: 'center',
        }).replace('text-anchor="middle"', 'text-anchor="end"')
      );
    } else if (lbl.align === 'left') {
      bodyParts.push(
        renderRichLineSvg(lbl.text, lbl.x, cy, {
          fontSize: lbl.size,
          fontFamily,
          fontWeight: lbl.bold ? 700 : 400,
          fill: lbl.color,
          align: 'left',
        })
      );
    } else {
      bodyParts.push(
        renderRichLineSvg(lbl.text, cx, cy, {
          fontSize: lbl.size,
          fontFamily,
          fontWeight: lbl.bold ? 700 : 400,
          fill: lbl.color,
          align: 'center',
        })
      );
    }
  }

  return {
    defs: defsParts.join(''),
    body: bodyParts.join('\n'),
  };
}
