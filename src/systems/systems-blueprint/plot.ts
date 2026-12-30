import { escapeXml, fmt, measureRichLine, ownLookup, renderRichLineSvg, sanitizeSvgColor } from '../../core/math';
import type {
  DiagramLayout,
  DiagramSpec,
  EdgeStyle,
  PlotSpec,
  SemanticRole,
} from '../../core/schema';
import type { SystemRenderOptions } from '../types';
import {
  getRolePalette,
  SYS_CANVAS_BG,
  SYS_INK_MUTED,
  SYS_INK_PRIMARY,
  SYS_PLOT_ROLE_COLOR,
  SYS_PLOT_SERIES,
  SYS_SANS_FONT,
  SYS_SERIF_FONT,
  SYS_TIMELINE_PHASES,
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
  yAxis: 'left' | 'right';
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

export interface SysPlotInset {
  highlightRect: Rect;
  outerRect: Rect;
  plotRect: Rect;
  rays: Array<{ x1: number; y1: number; x2: number; y2: number }>;
  ticksPath: string;
  traces: Array<{
    stroke: string;
    dash: string;
    line: string;
    bands: string[];
    bandFill: string;
  }>;
  symbols: SysPlotSymbol[];
  xTicks: Array<{ text: string; x: number; y: number }>;
  yTicks: Array<{ text: string; x: number; y: number }>;
  label?: { text: string; x: number; y: number };
}

export interface SysTimelineBlock extends Rect {
  index: number;
  laneIndex: number;
  fill: string;
  hatch: SystemsHatchKind;
  dashed: boolean;
  label?: string;
  labelFontSize: number;
}

export interface SysTimelineMarker {
  x: number;
  y1: number;
  y2: number;
  color: string;
  dash: string;
  label?: string;
  labelRect?: Rect;
}

export interface SysTimelineDependency {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  dash: string;
}

export interface SysTimelineData {
  laneBands: Array<{ y: number; height: number; shaded: boolean }>;
  blocks: SysTimelineBlock[];
  markers: SysTimelineMarker[];
  dependencies: SysTimelineDependency[];
}

export interface SysHeatmapCell extends Rect {
  fill: string;
  label?: string;
  textColor: string;
}

export interface SysHeatmapData {
  cells: SysHeatmapCell[];
  colorbar?: {
    rect: Rect;
    stops: Array<{ offset: number; color: string }>;
    ticks: Array<{ y: number; text: string }>;
    label?: { text: string; x: number; y: number };
  };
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
  betterCue?: { dir: 'higher' | 'lower'; text: string; arrowX: number; textX: number; y: number };
  inset?: SysPlotInset;
  timeline?: SysTimelineData;
  heatmap?: SysHeatmapData;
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

function normalizePlotSeries(
  p: Extract<PlotSpec, { kind: 'bar' | 'grouped-bar' | 'line' | 'scatter' }>
): { series: SysPlotSeries[]; categories: string[] } {
  if (p.kind === 'bar') {
    const categories = p.bars.map((b) => b.label);
    const series: SysPlotSeries[] = p.bars.map((b, i) => {
      const slot = ownLookup(p.entitySlots, b.label);
      const tokenIdx = slot !== undefined ? slot : i;
      const token = SYS_PLOT_SERIES[tokenIdx % SYS_PLOT_SERIES.length];
      const role = b.role ?? PLOT_ROLES[tokenIdx % PLOT_ROLES.length];
      const threaded = sanitizeSvgColor(b.color) ?? sanitizeSvgColor(ownLookup(p.entityColors, b.label));
      const fill = threaded ?? (slot !== undefined ? token.fill : b.role ? SYS_PLOT_ROLE_COLOR[b.role] : token.fill);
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
        yAxis: 'left',
        points: [{ x: i, y: b.value, error: b.error, label: b.valueLabel }],
      };
    });
    return { series, categories };
  }

  if (p.kind === 'grouped-bar') {
    const series: SysPlotSeries[] = p.series.map((s, i) => {
      const slot = ownLookup(p.entitySlots, s.name);
      const tokenIdx = slot !== undefined ? slot : i;
      const token = SYS_PLOT_SERIES[tokenIdx % SYS_PLOT_SERIES.length];
      const role = s.role ?? PLOT_ROLES[tokenIdx % PLOT_ROLES.length];
      const threaded = sanitizeSvgColor(s.color) ?? sanitizeSvgColor(ownLookup(p.entityColors, s.name));
      const fill = threaded ?? (slot !== undefined ? token.fill : s.role ? SYS_PLOT_ROLE_COLOR[s.role] : token.fill);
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
        yAxis: 'left',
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
    const slot = ownLookup(p.entitySlots, s.name);
    const tokenIdx = slot !== undefined ? slot : i;
    const token = SYS_PLOT_SERIES[tokenIdx % SYS_PLOT_SERIES.length];
    const role = s.role ?? PLOT_ROLES[tokenIdx % PLOT_ROLES.length];
    const threaded = sanitizeSvgColor(s.color) ?? sanitizeSvgColor(ownLookup(p.entityColors, s.name));
    const stroke = threaded ?? (slot !== undefined ? token.stroke : s.role ? SYS_PLOT_ROLE_COLOR[s.role] : token.stroke);
    const fill = threaded ?? (slot !== undefined ? token.fill : s.role ? SYS_PLOT_ROLE_COLOR[s.role] : token.fill);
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
      yAxis: s.yAxis ?? 'left',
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
  if (p.kind === 'timeline') {
    return layoutTimelinePlot(spec, p);
  }
  if (p.kind === 'heatmap') {
    return layoutHeatmapPlot(spec, p);
  }
  const isBar = p.kind === 'bar' || p.kind === 'grouped-bar';
  const isGroupedBar = p.kind === 'grouped-bar';
  const horizontal = isBar && p.orientation === 'horizontal';
  const fourSpine = !isBar;
  const showGrid = p.grid ?? true;

  const { series, categories } = normalizePlotSeries(p);
  const categoricalX = isBar || categories.length > 0;
  const hasRightAxis = !isBar && (Boolean(p.y2Label) || series.some((s) => s.yAxis === 'right'));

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

  // Measure numeric values for scale bounds (split left vs. right Y-axis)
  const yValues: number[] = [];
  const y2Values: number[] = [];
  const xValues: number[] = [];
  for (const s of series) {
    const targetY = !isBar && s.yAxis === 'right' ? y2Values : yValues;
    for (const pt of s.points) {
      targetY.push(pt.y);
      if (pt.error) {
        targetY.push(pt.y + pt.error);
        if (p.yScale !== 'log' || pt.y - pt.error > 0) {
          targetY.push(pt.y - pt.error);
        }
      }
      if (pt.band) {
        targetY.push(pt.band[0], pt.band[1]);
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
  if (hasRightAxis && y2Values.length === 0) {
    y2Values.push(...yValues);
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

  const roughY2Scale = hasRightAxis
    ? buildNumericScale(y2Values, p.y2Domain, false, false, 0, 100, 5, undefined, p.y2Unit)
    : null;
  const maxY2TickW = roughY2Scale
    ? Math.max(
        26,
        ...roughY2Scale.ticks.map((t) => measureRichLine(t.text, tickFontSize, false, 'serif').width)
      )
    : 0;
  const rightAxisSpace = hasRightAxis ? maxY2TickW + (p.y2Label ? 26 : 12) : 0;

  const leftMargin = pad + maxYTickW + (p.yLabel ? 26 : 12);
  const rightMargin = pad + rightAxisSpace + rightLegendW + (horizontal && p.showValues ? 42 : 16);
  const betterH = p.better ? 14 : 0;
  const topMargin = pad + headerHeight + topLegendH + sigHeight + betterH + (p.showValues && !horizontal ? 14 : 6);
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

  const y2Scale = hasRightAxis
    ? buildNumericScale(y2Values, p.y2Domain, false, false, B, T, 5, undefined, p.y2Unit)
    : null;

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
      if (fourSpine && !hasRightAxis) {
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

  // Secondary Right Y-Axis ticks & title
  if (y2Scale && !horizontal) {
    for (const tk of y2Scale.ticks) {
      if (tk.at < T - 0.5 || tk.at > B + 0.5) continue;
      tickSegs.push(`M${fmt(R)} ${fmt(tk.at)} h${tickLen}`);
      const m = measureRichLine(tk.text, tickFontSize, false, 'serif');
      labels.push({
        kind: 'tick',
        text: tk.text,
        x: Math.min(width - m.width - 2, R + tickLen + 4),
        y: tk.at - m.height / 2,
        width: m.width,
        height: m.height,
        size: tickFontSize,
        bold: false,
        ink: 'axis',
        color: SYS_INK_PRIMARY,
        angle: 0,
        align: 'left',
      });
    }
    if (p.y2Label) {
      const m = measureRichLine(p.y2Label, axisFontSize, true, 'serif');
      const cy = T + area.height / 2;
      const cx = Math.min(width - pad + 4 - m.height / 2, R + tickLen + 4 + maxY2TickW + 12);
      labels.push({
        kind: 'axis',
        text: p.y2Label,
        x: Math.min(width - m.height - 2, cx - m.height / 2),
        y: Math.max(2, cy - m.width / 2),
        width: m.height,
        height: Math.min(area.height, m.width),
        size: axisFontSize,
        bold: true,
        ink: 'axis',
        color: SYS_INK_PRIMARY,
        angle: 90,
        align: 'center',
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
        const isZeroVal = Math.abs(pt.y) < 1e-12;
        if (horizontal) {
          const rawW = Math.abs(valPos - zeroPos);
          reverse = pt.y < 0;
          if (isZeroVal) {
            const w = 1.8;
            const x0 = valScale.max <= 0 ? zeroPos - w : zeroPos;
            barRect = { x: x0, y: baseOffset, width: w, height: barThick };
          } else {
            const w = Math.max(1.5, rawW);
            const x0 = reverse ? zeroPos - w : zeroPos;
            barRect = { x: x0, y: baseOffset, width: w, height: barThick };
          }
        } else {
          const rawH = Math.abs(zeroPos - valPos);
          reverse = pt.y < 0;
          if (isZeroVal) {
            const h = 1.8;
            const y0 = valScale.max <= 0 ? zeroPos : zeroPos - h;
            barRect = { x: baseOffset, y: y0, width: barThick, height: h };
          } else {
            const h = Math.max(1.5, rawH);
            const y0 = reverse ? zeroPos : zeroPos - h;
            barRect = { x: baseOffset, y: y0, width: barThick, height: h };
          }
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

    const barBetterCue: SystemsPlotData['betterCue'] = p.better
      ? (() => {
          const cueText = p.better === 'higher' ? 'higher is better' : 'lower is better';
          const cueW = measureRichLine(cueText, 8.2, false, 'sans').width;
          const arrowX = Math.max(L + 4, R - cueW - 8);
          return {
            dir: p.better,
            text: cueText,
            arrowX,
            textX: arrowX + 5,
            y: Math.max(pad + headerHeight + topLegendH + 6, T - 8 - sigHeight),
          };
        })()
      : undefined;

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
      betterCue: barBetterCue,
    };

    return finalizePlotLayout(spec, width, height, headerHeight, sysPlot);
  }

  // Line / Scatter plots
  for (let sIdx = 0; sIdx < series.length; sIdx++) {
    const s = series[sIdx];
    const sScale = s.yAxis === 'right' && y2Scale ? y2Scale : valScale;
    const coords = s.points.map((pt) => ({
      pt,
      x: resolveX(pt.x),
      y: sScale.pos(pt.y),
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
        .map((c, idx) => `${idx === 0 ? 'M' : 'L'}${fmt(c.x)} ${fmt(sScale.pos(c.pt.band![1]))}`)
        .join(' ');
      const lower = [...bandCoords]
        .reverse()
        .map((c) => `L${fmt(c.x)} ${fmt(sScale.pos(c.pt.band![0]))}`)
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
        const loVal = p.yScale === 'log' && s.yAxis !== 'right' ? Math.max(1e-6, c.pt.y - c.pt.error) : c.pt.y - c.pt.error;
        const hiVal = c.pt.y + c.pt.error;
        const pLo = sScale.pos(loVal);
        const pHi = sScale.pos(hiVal);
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

  // In-Plot Zoomed Inset Box (IEEE TC / OSDI)
  let insetData: SysPlotInset | undefined;
  if (p.inset && xNumericScale) {
    const ins = p.inset;
    const hx1 = Math.max(L, Math.min(R, xNumericScale.pos(ins.xDomain[0])));
    const hx2 = Math.max(L, Math.min(R, xNumericScale.pos(ins.xDomain[1])));
    const hyTop = Math.max(T, Math.min(B, valScale.pos(ins.yDomain[1])));
    const hyBot = Math.max(T, Math.min(B, valScale.pos(ins.yDomain[0])));
    const highlightRect: Rect = {
      x: Math.min(hx1, hx2),
      y: Math.min(hyTop, hyBot),
      width: Math.max(4, Math.abs(hx2 - hx1)),
      height: Math.max(4, Math.abs(hyBot - hyTop)),
    };

    const outerW = Math.max(88, Math.min(area.width * 0.56, area.width * ins.widthRatio));
    const outerH = Math.max(66, Math.min(area.height * 0.56, area.height * ins.heightRatio));
    const insMargin = 8;
    let ox = R - outerW - insMargin;
    let oy = T + insMargin;
    if (ins.position === 'tl') {
      ox = L + insMargin;
      oy = T + insMargin;
    } else if (ins.position === 'br') {
      ox = R - outerW - insMargin;
      oy = B - outerH - insMargin;
    } else if (ins.position === 'bl') {
      ox = L + insMargin;
      oy = B - outerH - insMargin;
    }
    const outerRect: Rect = { x: ox, y: oy, width: outerW, height: outerH };

    const insTickFont = 7.4;
    const insLeftPad = 24;
    const insRightPad = 7;
    const insTopPad = ins.label ? 15 : 6;
    const insBotPad = 14;
    const plotRect: Rect = {
      x: ox + insLeftPad,
      y: oy + insTopPad,
      width: Math.max(36, outerW - insLeftPad - insRightPad),
      height: Math.max(28, outerH - insTopPad - insBotPad),
    };

    const iL = plotRect.x;
    const iR = plotRect.x + plotRect.width;
    const iT = plotRect.y;
    const iB = plotRect.y + plotRect.height;

    const ixScale = buildNumericScale(
      ins.xDomain,
      ins.xDomain,
      p.xScale === 'log',
      false,
      iL,
      iR,
      2,
      undefined,
      p.xUnit
    );
    const iyScale = buildNumericScale(
      ins.yDomain,
      ins.yDomain,
      p.yScale === 'log',
      false,
      iB,
      iT,
      2,
      p.yFormat,
      p.yUnit
    );

    const insTickSegs: string[] = [];
    const insXTicks: Array<{ text: string; x: number; y: number }> = [];
    const insYTicks: Array<{ text: string; x: number; y: number }> = [];
    for (const tk of ixScale.ticks) {
      if (tk.at < iL - 0.5 || tk.at > iR + 0.5) continue;
      insTickSegs.push(`M${fmt(tk.at)} ${fmt(iB)} v2.5`);
      insXTicks.push({ text: tk.text, x: tk.at, y: iB + 8.5 });
    }
    for (const tk of iyScale.ticks) {
      if (tk.at < iT - 0.5 || tk.at > iB + 0.5) continue;
      insTickSegs.push(`M${fmt(iL - 2.5)} ${fmt(tk.at)} h2.5`);
      insYTicks.push({ text: tk.text, x: iL - 4, y: tk.at });
    }

    const insTraces: SysPlotInset['traces'] = [];
    const insSymbols: SysPlotSymbol[] = [];
    for (let sIdx = 0; sIdx < series.length; sIdx++) {
      const s = series[sIdx];
      if (s.yAxis === 'right') continue;
      const pts = s.points
        .filter((pt): pt is typeof pt & { x: number } => typeof pt.x === 'number')
        .map((pt) => ({
          pt,
          x: ixScale.pos(pt.x),
          y: iyScale.pos(pt.y),
        }));
      const lCmds: string[] = [];
      if (s.connect && pts.length >= 2) {
        pts.forEach((c, idx) => {
          lCmds.push(`${idx === 0 ? 'M' : 'L'}${fmt(c.x)} ${fmt(c.y)}`);
        });
      }
      const iBands: string[] = [];
      const bPts = pts.filter((c) => c.pt.band);
      if (bPts.length >= 2) {
        const up = bPts
          .map((c, idx) => `${idx === 0 ? 'M' : 'L'}${fmt(c.x)} ${fmt(iyScale.pos(c.pt.band![1]))}`)
          .join(' ');
        const lo = [...bPts]
          .reverse()
          .map((c) => `L${fmt(c.x)} ${fmt(iyScale.pos(c.pt.band![0]))}`)
          .join(' ');
        iBands.push(`${up} ${lo} Z`);
      }
      insTraces.push({
        stroke: s.stroke,
        dash: s.dash,
        line: lCmds.join(' '),
        bands: iBands,
        bandFill: s.fill,
      });
      for (const c of pts) {
        if (s.marker !== 'none') {
          insSymbols.push({
            x: c.x,
            y: c.y,
            index: sIdx,
            seriesIndex: sIdx,
            radius: 2.5,
            marker: s.marker,
            fill: s.fill,
            stroke: s.stroke,
            hollow: s.hollow,
            highlight: Boolean(c.pt.highlight),
          });
        }
      }
    }

    // Two tangent projection rays connecting highlight box corners to outer inset card
    const hcx = highlightRect.x + highlightRect.width / 2;
    const hcy = highlightRect.y + highlightRect.height / 2;
    const ocx = outerRect.x + outerRect.width / 2;
    const ocy = outerRect.y + outerRect.height / 2;
    const hxL = highlightRect.x;
    const hxR = highlightRect.x + highlightRect.width;
    const hyT = highlightRect.y;
    const hyB = highlightRect.y + highlightRect.height;
    const oxL = outerRect.x;
    const oxR = outerRect.x + outerRect.width;
    const oyT = outerRect.y;
    const oyB = outerRect.y + outerRect.height;

    const rays =
      (ocx >= hcx && ocy <= hcy) || (ocx < hcx && ocy > hcy)
        ? [
            { x1: hxL, y1: hyT, x2: oxL, y2: oyT },
            { x1: hxR, y1: hyB, x2: oxR, y2: oyB },
          ]
        : [
            { x1: hxR, y1: hyT, x2: oxR, y2: oyT },
            { x1: hxL, y1: hyB, x2: oxL, y2: oyB },
          ];

    // Keep unused insTickFont referenced cleanly
    void insTickFont;

    insetData = {
      highlightRect,
      outerRect,
      plotRect,
      rays,
      ticksPath: insTickSegs.join(' '),
      traces: insTraces,
      symbols: insSymbols,
      xTicks: insXTicks,
      yTicks: insYTicks,
      label: ins.label
        ? { text: ins.label, x: plotRect.x + plotRect.width / 2, y: outerRect.y + 8 }
        : undefined,
    };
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
    width,
    rightAxisSpace
  );

  let betterCue: SystemsPlotData['betterCue'];
  if (p.better) {
    const cueText = p.better === 'higher' ? 'higher is better' : 'lower is better';
    const cueW = measureRichLine(cueText, 8.2, false, 'sans').width;
    const arrowX = Math.max(L + 4, R - cueW - 8);
    betterCue = {
      dir: p.better,
      text: cueText,
      arrowX,
      textX: arrowX + 5,
      y: Math.max(pad + headerHeight + topLegendH + 6, T - 8 - sigHeight),
    };
  }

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
    betterCue,
    traces,
    bars,
    symbols,
    errorStems: errorStemSegs.join(' '),
    errorCaps: errorCapSegs.join(' '),
    reference,
    legendBox,
    legendEntries,
    significance: [],
    inset: insetData,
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
  canvasWidth: number,
  rightAxisOffset = 0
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

  let boxX = area.x + area.width + rightAxisOffset + 10;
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

function resolveLaneIndex(ref: number | string, lanes: string[]): number {
  if (typeof ref === 'number') {
    return Math.max(0, Math.min(lanes.length - 1, ref));
  }
  const idx = lanes.indexOf(ref);
  return idx >= 0 ? idx : 0;
}

function isDarkHexColor(hex: string): boolean {
  const m = /^#([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return false;
  const r = parseInt(m[1].slice(0, 2), 16);
  const g = parseInt(m[1].slice(2, 4), 16);
  const b = parseInt(m[1].slice(4, 6), 16);
  return 0.299 * r + 0.587 * g + 0.114 * b < 135;
}

function fitBlockLabel(
  raw: string,
  maxWidth: number
): { text: string; fontSize: number } | null {
  const trimmed = raw.trim();
  if (!trimmed || maxWidth < 10) return null;
  for (const fs of [8.8, 8.0, 7.2]) {
    const m = measureRichLine(trimmed, fs, true, 'sans');
    if (m.width <= maxWidth - 3) {
      return { text: trimmed, fontSize: fs };
    }
  }
  // Truncate cleanly if narrow
  const fs = 7.2;
  let cut = trimmed;
  while (cut.length > 1 && measureRichLine(`${cut}…`, fs, true, 'sans').width > maxWidth - 3) {
    cut = cut.slice(0, -1);
  }
  if (measureRichLine(cut, fs, true, 'sans').width <= maxWidth - 2) {
    return { text: cut.length < trimmed.length ? `${cut}…` : cut, fontSize: fs };
  }
  return null;
}

/**
 * Pipeline / Gantt Execution Timeline (`plot.kind === 'timeline'`)
 * Grounded in MegaScale (NSDI 2024 Fig. 2 & 4), Sarathi-Serve, and FlashInfer (Fig. 6).
 */
function layoutTimelinePlot(
  spec: DiagramSpec,
  p: Extract<PlotSpec, { kind: 'timeline' }>
): DiagramLayout {
  const pad = Math.max(14, Math.min(24, spec.padding ?? 20));
  const titleFontSize = 13.5;
  const subtitleFontSize = 10.5;
  const tickFontSize = 9.5;
  const axisFontSize = 10.5;
  const legendFontSize = 9.2;

  const labels: SysPlotLabel[] = [];

  // Title & subtitle
  let headerY = pad;
  const titleMetric = spec.title ? measureRichLine(spec.title, titleFontSize, true, 'serif') : null;
  const subMetric = spec.subtitle
    ? measureRichLine(spec.subtitle, subtitleFontSize, false, 'serif')
    : null;
  let headerHeight = 0;
  if (titleMetric) headerHeight += titleMetric.height + 4;
  if (subMetric) headerHeight += subMetric.height + 4;
  if (headerHeight > 0) headerHeight += 8;

  // Collect unique phases present in blocks for automatic top phase legend strip
  const phaseOrder: Array<'forward' | 'backward' | 'comm' | 'bubble' | 'prefill' | 'decode' | 'custom'> = [
    'forward',
    'backward',
    'prefill',
    'decode',
    'comm',
    'bubble',
    'custom',
  ];
  const presentPhases = new Map<string, { name: string; fill: string; hatch: SystemsHatchKind }>();
  for (const blk of p.blocks) {
    const ph = blk.phase ?? 'custom';
    if (presentPhases.has(ph)) continue;
    const tok = SYS_TIMELINE_PHASES[ph];
    const fill =
      blk.color ??
      (ph === 'custom' && blk.role ? getRolePalette(blk.role).leafFill : tok.fill);
    const hatched = blk.hatched ?? Boolean(tok.defaultHatched);
    const hatch: SystemsHatchKind = hatched
      ? isDarkHexColor(fill)
        ? 'diag-45-white'
        : 'diag-45-dark'
      : 'solid';
    presentPhases.set(ph, { name: tok.label, fill, hatch });
  }
  const legendPhases = phaseOrder
    .filter((ph) => presentPhases.has(ph))
    .map((ph, idx) => ({
      index: idx,
      ...presentPhases.get(ph)!,
    }));
  const showPhaseLegend = legendPhases.length >= 2;

  // Measure left lane labels
  const maxLaneW = Math.max(
    44,
    ...p.lanes.map((ln) => measureRichLine(ln, tickFontSize, false, 'serif').width)
  );
  const leftMargin = pad + maxLaneW + (p.yLabel ? 26 : 14);
  const rightMargin = pad + 18;

  const hasMarkerLabels = Boolean(p.markers?.some((m) => Boolean(m.label)));
  const markerTopReserve = hasMarkerLabels ? 18 : 4;
  const phaseLegendH = showPhaseLegend ? 26 : 0;
  const topMargin = pad + headerHeight + phaseLegendH + markerTopReserve;
  const bottomMargin = pad + 20 + (p.xLabel ? 20 : 4) + (spec.caption ? 18 : 0);

  const laneH = p.height
    ? Math.max(22, Math.min(36, Math.floor((p.height - topMargin - bottomMargin) / Math.max(1, p.lanes.length))))
    : 28;
  const plotH = Math.max(p.lanes.length * laneH, 80);

  const defaultW = p.width ?? 540;
  const width = Math.max(
    defaultW,
    leftMargin + rightMargin + 240,
    titleMetric ? titleMetric.width + pad * 2 : 0
  );
  const height = Math.max(p.height ?? 0, topMargin + plotH + bottomMargin);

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
  const actualLaneH = area.height / Math.max(1, p.lanes.length);

  // Build numeric time scale
  const tVals: number[] = [];
  for (const blk of p.blocks) {
    tVals.push(blk.start, blk.end);
  }
  for (const m of p.markers ?? []) tVals.push(m.at);
  for (const d of p.dependencies ?? []) tVals.push(d.fromTime, d.toTime);

  const rawMin = Math.min(...tVals);
  const rawMax = Math.max(...tVals);
  const domain: [number, number] = p.xDomain
    ? p.xDomain
    : [rawMin >= 0 && rawMin <= (rawMax - rawMin) * 0.12 ? 0 : rawMin, rawMax > rawMin ? rawMax : rawMin + 1];

  const xScale = buildNumericScale(tVals, domain, false, false, L, R, 6, undefined, p.xUnit);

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

  // Automatic top phase legend strip
  let legendBox: Rect | undefined;
  const legendEntries: SysPlotLegendEntry[] = [];
  if (showPhaseLegend) {
    const pseudoSeries: SysPlotSeries[] = legendPhases.map((lp, idx) => ({
      index: idx,
      name: lp.name,
      role: 'neutral',
      fill: lp.fill,
      stroke: SYS_INK_PRIMARY,
      hatch: lp.hatch,
      marker: 'none',
      hollow: false,
      dash: '',
      connect: false,
      highlight: false,
      yAxis: 'left',
      points: [],
    }));
    const built = buildLegendLayout(
      'top',
      pseudoSeries,
      area,
      pad,
      headerHeight,
      true,
      legendFontSize,
      width
    );
    legendBox = built.legendBox;
    legendEntries.push(...built.legendEntries);
  }

  // Lane track bands & right-aligned serif lane labels
  const laneBands: SysTimelineData['laneBands'] = [];
  const tickSegs: string[] = [];
  const gridSegs: string[] = [];
  const tickLen = 4;

  p.lanes.forEach((laneName, idx) => {
    const ly = T + idx * actualLaneH;
    laneBands.push({ y: ly, height: actualLaneH, shaded: idx % 2 === 1 });
    const cy = ly + actualLaneH / 2;
    const m = measureRichLine(laneName, tickFontSize, false, 'serif');
    labels.push({
      kind: 'tick',
      text: laneName,
      x: Math.max(2, L - 8 - m.width),
      y: cy - m.height / 2,
      width: m.width,
      height: m.height,
      size: tickFontSize,
      bold: false,
      ink: 'axis',
      color: SYS_INK_PRIMARY,
      angle: 0,
      align: 'right',
    });
  });

  // Bottom X-axis ticks & light vertical gridlines
  for (const tk of xScale.ticks) {
    if (tk.at < L - 0.5 || tk.at > R + 0.5) continue;
    tickSegs.push(`M${fmt(tk.at)} ${fmt(B)} v${tickLen}`);
    if ((p.grid ?? true) && tk.at > L + 1 && tk.at < R - 1) {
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

  // Axis titles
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

  // Execution blocks (0px horizontal gap between contiguous cells, 0.9px #000000 border)
  const blockPadY = Math.min(3.5, Math.max(2, actualLaneH * 0.11));
  const blockH = Math.max(10, actualLaneH - blockPadY * 2);
  const blocks: SysTimelineBlock[] = p.blocks.map((blk, idx) => {
    const laneIdx = resolveLaneIndex(blk.lane, p.lanes);
    const x1 = xScale.pos(blk.start);
    const x2 = xScale.pos(blk.end);
    const bx = Math.min(x1, x2);
    const bw = Math.max(1.5, Math.abs(x2 - x1));
    const by = T + laneIdx * actualLaneH + blockPadY;

    const ph = blk.phase ?? 'custom';
    const tok = SYS_TIMELINE_PHASES[ph];
    const fill =
      blk.color ??
      (ph === 'custom' && blk.role ? getRolePalette(blk.role).leafFill : tok.fill);
    const hatched = blk.hatched ?? Boolean(tok.defaultHatched);
    const hatch: SystemsHatchKind = hatched
      ? isDarkHexColor(fill)
        ? 'diag-45-white'
        : 'diag-45-dark'
      : 'solid';

    const fitted = blk.label ? fitBlockLabel(blk.label, bw) : null;

    return {
      index: idx,
      laneIndex: laneIdx,
      x: bx,
      y: by,
      width: bw,
      height: blockH,
      fill,
      hatch,
      dashed: Boolean(blk.dashed),
      label: fitted?.text,
      labelFontSize: fitted?.fontSize ?? 8.4,
    };
  });

  // Vertical epoch / barrier markers with non-overlapping top white-backed labels
  const markers: SysTimelineMarker[] = [];
  const placedMarkerBoxes: Rect[] = [];
  for (const mk of p.markers ?? []) {
    const mx = xScale.pos(mk.at);
    const color = mk.color ?? '#CC0000';
    const dash = edgeStyleDash(mk.style ?? 'dashed');
    let labelRect: Rect | undefined;
    if (mk.label) {
      const m = measureRichLine(mk.label, 8.2, true, 'sans');
      const lw = Math.ceil(m.width + 6);
      const lh = Math.ceil(m.height + 2);
      const baseX = Math.max(L, Math.min(R - lw, mx - lw / 2));
      let cand: Rect = { x: baseX, y: T - lh - 3, width: lw, height: lh };
      if (placedMarkerBoxes.some((pb) => rectsCollide(cand, pb, 1))) {
        cand = { x: baseX, y: T + 3, width: lw, height: lh };
      }
      placedMarkerBoxes.push(cand);
      labelRect = cand;
    }
    markers.push({
      x: mx,
      y1: T,
      y2: B,
      color,
      dash,
      label: mk.label,
      labelRect,
    });
  }

  // Cross-lane dependency arrows
  const dependencies: SysTimelineDependency[] = (p.dependencies ?? []).map((dep) => {
    const fl = resolveLaneIndex(dep.fromLane, p.lanes);
    const tl = resolveLaneIndex(dep.toLane, p.lanes);
    const x1 = xScale.pos(dep.fromTime);
    const x2 = xScale.pos(dep.toTime);
    const fCy = T + fl * actualLaneH + actualLaneH / 2;
    const tCy = T + tl * actualLaneH + actualLaneH / 2;
    const dirY = tl > fl ? 1 : tl < fl ? -1 : 0;
    const y1 = dirY !== 0 ? fCy + dirY * (blockH * 0.42) : fCy;
    const y2 = dirY !== 0 ? tCy - dirY * (blockH * 0.42) : tCy;
    return {
      x1,
      y1,
      x2,
      y2,
      dash: edgeStyleDash(dep.style ?? 'dashed'),
    };
  });

  const axesPath = `M${fmt(L)} ${fmt(T)} H${fmt(R)} V${fmt(B)} H${fmt(L)} Z`;
  const sysPlot: SystemsPlotData = {
    area,
    horizontal: false,
    isBar: false,
    isGroupedBar: false,
    fourSpine: true,
    showGrid: p.grid ?? true,
    series: [],
    labels,
    gridPath: gridSegs.join(' '),
    axesPath,
    ticksPath: tickSegs.join(' '),
    traces: [],
    bars: [],
    symbols: [],
    errorStems: '',
    errorCaps: '',
    legendBox,
    legendEntries,
    significance: [],
    timeline: {
      laneBands,
      blocks,
      markers,
      dependencies,
    },
  };

  return finalizePlotLayout(spec, width, height, headerHeight, sysPlot);
}

function interpolateHex(c1: string, c2: string, t: number): string {
  const clamped = Math.max(0, Math.min(1, t));
  const parse = (h: string) => [
    parseInt(h.slice(1, 3), 16),
    parseInt(h.slice(3, 5), 16),
    parseInt(h.slice(5, 7), 16),
  ];
  const a = parse(c1);
  const b = parse(c2);
  const r = Math.round(a[0] + (b[0] - a[0]) * clamped);
  const g = Math.round(a[1] + (b[1] - a[1]) * clamped);
  const bl = Math.round(a[2] + (b[2] - a[2]) * clamped);
  return `#${r.toString(16).padStart(2, '0')}${g.toString(16).padStart(2, '0')}${bl.toString(16).padStart(2, '0')}`;
}

function sampleHeatmapColor(palette: 'diverging' | 'sequential' | 'viridis', t: number): string {
  const c = Math.max(0, Math.min(1, t));
  if (palette === 'diverging') {
    return c < 0.5
      ? interpolateHex('#2166AC', '#F7F7F7', c * 2)
      : interpolateHex('#F7F7F7', '#B2182B', (c - 0.5) * 2);
  }
  if (palette === 'viridis') {
    if (c < 0.33) return interpolateHex('#440154', '#31688E', c / 0.33);
    if (c < 0.66) return interpolateHex('#31688E', '#35B779', (c - 0.33) / 0.33);
    return interpolateHex('#35B779', '#FDE725', (c - 0.66) / 0.34);
  }
  // sequential (print-safe blue)
  return c < 0.5
    ? interpolateHex('#F7FBFF', '#6AAED6', c * 2)
    : interpolateHex('#6AAED6', '#08306B', (c - 0.5) * 2);
}

/**
 * Exhaustive IEEE / USENIX Heatmap Plot (`plot.kind === 'heatmap'`).
 */
function layoutHeatmapPlot(
  spec: DiagramSpec,
  p: Extract<PlotSpec, { kind: 'heatmap' }>
): DiagramLayout {
  const pad = Math.max(14, Math.min(24, spec.padding ?? 20));
  const titleFontSize = 13.5;
  const subtitleFontSize = 10.5;
  const tickFontSize = 9.0;
  const axisFontSize = 10.5;

  const labels: SysPlotLabel[] = [];
  let headerY = pad;
  const titleMetric = spec.title ? measureRichLine(spec.title, titleFontSize, true, 'serif') : null;
  const subMetric = spec.subtitle
    ? measureRichLine(spec.subtitle, subtitleFontSize, false, 'serif')
    : null;
  let headerHeight = 0;
  if (titleMetric) headerHeight += titleMetric.height + 4;
  if (subMetric) headerHeight += subMetric.height + 4;
  if (headerHeight > 0) headerHeight += 8;

  const maxRowW = Math.max(
    34,
    ...p.rows.map((r) => measureRichLine(r, tickFontSize, false, 'serif').width)
  );
  const leftMargin = pad + maxRowW + (p.yLabel ? 24 : 12);
  const cbWidth = 12;
  const rightMargin = pad + cbWidth + 46 + (p.colorbarLabel ? 16 : 0);
  const topMargin = pad + headerHeight + 8;
  const bottomMargin = pad + 24 + (p.xLabel ? 20 : 4);

  const cellW = Math.max(26, Math.min(54, Math.floor((p.width ?? 420 - leftMargin - rightMargin) / p.cols.length)));
  const cellH = Math.max(22, Math.min(44, Math.floor((p.height ?? 300 - topMargin - bottomMargin) / p.rows.length)));

  const plotW = Math.max(120, p.cols.length * cellW);
  const plotH = Math.max(100, p.rows.length * cellH);
  const width = Math.max(p.width ?? 0, leftMargin + plotW + rightMargin, titleMetric ? titleMetric.width + pad * 2 : 0);
  const height = Math.max(p.height ?? 0, topMargin + plotH + bottomMargin);

  const area: Rect = {
    x: leftMargin,
    y: topMargin,
    width: width - leftMargin - rightMargin,
    height: height - topMargin - bottomMargin,
  };
  const cw = area.width / p.cols.length;
  const ch = area.height / p.rows.length;

  // Compute numeric domain
  const flatVals: number[] = [];
  for (const row of p.values) {
    for (const v of row) {
      if (v !== null && Number.isFinite(v)) flatVals.push(v);
    }
  }
  let lo = p.valueDomain ? p.valueDomain[0] : flatVals.length > 0 ? Math.min(...flatVals) : 0;
  let hi = p.valueDomain ? p.valueDomain[1] : flatVals.length > 0 ? Math.max(...flatVals) : 1;
  if (!p.valueDomain && p.palette === 'diverging') {
    const mag = Math.max(Math.abs(lo), Math.abs(hi)) || 1;
    lo = -mag;
    hi = mag;
  }
  const span = Math.max(1e-9, hi - lo);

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

  const cells: SysHeatmapCell[] = [];
  for (let r = 0; r < p.rows.length; r++) {
    for (let c = 0; c < p.cols.length; c++) {
      if (p.triangle === 'lower' && c > r) continue;
      if (p.triangle === 'upper' && c < r) continue;
      const val = p.values[r]?.[c];
      if (val === null || val === undefined) continue;
      const t = (val - lo) / span;
      const fill = sampleHeatmapColor(p.palette, t);
      const cellTxt =
        p.cellLabels?.[r]?.[c] ??
        (p.showValues ? (Number.isInteger(val) ? String(val) : val.toFixed(2)) : undefined);
      cells.push({
        x: area.x + c * cw,
        y: area.y + r * ch,
        width: cw,
        height: ch,
        fill,
        label: cellTxt,
        textColor: isDarkHexColor(fill) ? '#FFFFFF' : '#000000',
      });
    }
  }

  // Row and column tick labels
  p.rows.forEach((rn, r) => {
    const m = measureRichLine(rn, tickFontSize, false, 'serif');
    labels.push({
      kind: 'tick',
      text: rn,
      x: Math.max(2, area.x - 6 - m.width),
      y: area.y + (r + 0.5) * ch - m.height / 2,
      width: m.width,
      height: m.height,
      size: tickFontSize,
      bold: false,
      ink: 'axis',
      color: SYS_INK_PRIMARY,
      angle: 0,
      align: 'right',
    });
  });
  p.cols.forEach((cn, c) => {
    const m = measureRichLine(cn, tickFontSize, false, 'serif');
    labels.push({
      kind: 'tick',
      text: cn,
      x: Math.max(2, Math.min(width - m.width - 2, area.x + (c + 0.5) * cw - m.width / 2)),
      y: area.y + area.height + 6,
      width: m.width,
      height: m.height,
      size: tickFontSize,
      bold: false,
      ink: 'axis',
      color: SYS_INK_PRIMARY,
      angle: 0,
      align: 'center',
    });
  });

  if (p.xLabel) {
    const m = measureRichLine(p.xLabel, axisFontSize, true, 'serif');
    labels.push({
      kind: 'axis',
      text: p.xLabel,
      x: area.x + area.width / 2 - m.width / 2,
      y: Math.min(height - m.height - 4, area.y + area.height + 22),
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

  const cbRect: Rect = {
    x: area.x + area.width + 12,
    y: area.y,
    width: cbWidth,
    height: area.height,
  };
  const stops = [0, 0.25, 0.5, 0.75, 1].map((t) => ({
    offset: Math.round(t * 100),
    color: sampleHeatmapColor(p.palette, 1 - t),
  }));
  const cbTicks = [
    { y: cbRect.y, text: formatTickValue(hi) },
    { y: cbRect.y + cbRect.height / 2, text: formatTickValue((lo + hi) / 2) },
    { y: cbRect.y + cbRect.height, text: formatTickValue(lo) },
  ];

  const axesPath = `M${fmt(area.x)} ${fmt(area.y)} H${fmt(area.x + area.width)} V${fmt(area.y + area.height)} H${fmt(area.x)} Z`;
  const sysPlot: SystemsPlotData = {
    area,
    horizontal: false,
    isBar: false,
    isGroupedBar: false,
    fourSpine: true,
    showGrid: false,
    series: [],
    labels,
    gridPath: '',
    axesPath,
    ticksPath: '',
    traces: [],
    bars: [],
    symbols: [],
    errorStems: '',
    errorCaps: '',
    legendEntries: [],
    significance: [],
    heatmap: {
      cells,
      colorbar: {
        rect: cbRect,
        stops,
        ticks: cbTicks,
        label: p.colorbarLabel
          ? { text: p.colorbarLabel, x: cbRect.x + cbRect.width + 34, y: cbRect.y + cbRect.height / 2 }
          : undefined,
      },
    },
  };

  return finalizePlotLayout(spec, width, height, headerHeight, sysPlot);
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

  // Timeline lane track bands (alternating subtle shading + crisp dividers)
  if (sysPlot.timeline) {
    for (const band of sysPlot.timeline.laneBands) {
      if (band.shaded) {
        bodyParts.push(
          `<rect x="${fmt(sysPlot.area.x)}" y="${fmt(band.y)}" width="${fmt(sysPlot.area.width)}" height="${fmt(band.height)}" fill="#F8F9FA" stroke="none"/>`
        );
      }
      if (band.y > sysPlot.area.y + 0.5) {
        bodyParts.push(
          `<line x1="${fmt(sysPlot.area.x)}" y1="${fmt(band.y)}" x2="${fmt(sysPlot.area.x + sysPlot.area.width)}" y2="${fmt(band.y)}" stroke="#E5E7EB" stroke-width="0.6"/>`
        );
      }
    }
  }

  // Dashed #9CA3AF gridlines
  if (sysPlot.gridPath) {
    bodyParts.push(
      `<path d="${sysPlot.gridPath}" fill="none" stroke="#9CA3AF" stroke-width="0.65" stroke-dasharray="2.5 2.5" stroke-opacity="0.75"/>`
    );
  }

  // Heatmap cells + colorbar
  if (sysPlot.heatmap) {
    for (const cell of sysPlot.heatmap.cells) {
      bodyParts.push(
        `<rect x="${fmt(cell.x)}" y="${fmt(cell.y)}" width="${fmt(cell.width)}" height="${fmt(cell.height)}" fill="${cell.fill}" stroke="#000000" stroke-width="0.6"/>`
      );
      if (cell.label) {
        bodyParts.push(
          renderRichLineSvg(cell.label, cell.x + cell.width / 2, cell.y + cell.height / 2, {
            fontSize: 8.2,
            fontFamily: SYS_SANS_FONT,
            fontWeight: 600,
            fill: cell.textColor,
            align: 'center',
          })
        );
      }
    }
    const cb = sysPlot.heatmap.colorbar;
    if (cb) {
      const gradId = `${idPrefix}hm-cb`;
      const stopXml = cb.stops
        .map((st) => `<stop offset="${st.offset}%" stop-color="${st.color}"/>`)
        .join('');
      defsParts.push(
        `<linearGradient id="${escapeXml(gradId)}" x1="0" y1="0" x2="0" y2="1">${stopXml}</linearGradient>`
      );
      bodyParts.push(
        `<rect x="${fmt(cb.rect.x)}" y="${fmt(cb.rect.y)}" width="${fmt(cb.rect.width)}" height="${fmt(cb.rect.height)}" fill="url(#${escapeXml(gradId)})" stroke="${SYS_INK_PRIMARY}" stroke-width="0.8"/>`
      );
      for (const tk of cb.ticks) {
        bodyParts.push(
          `<line x1="${fmt(cb.rect.x + cb.rect.width)}" y1="${fmt(tk.y)}" x2="${fmt(cb.rect.x + cb.rect.width + 3)}" y2="${fmt(tk.y)}" stroke="${SYS_INK_PRIMARY}" stroke-width="0.8"/>`
        );
        bodyParts.push(
          renderRichLineSvg(tk.text, cb.rect.x + cb.rect.width + 5, tk.y, {
            fontSize: 8.4,
            fontFamily: SYS_SERIF_FONT,
            fontWeight: 400,
            fill: SYS_INK_PRIMARY,
            align: 'left',
          })
        );
      }
      if (cb.label) {
        const inner = renderRichLineSvg(cb.label.text, 0, 0, {
          fontSize: 9.0,
          fontFamily: SYS_SERIF_FONT,
          fontWeight: 700,
          fill: SYS_INK_PRIMARY,
          align: 'center',
        });
        bodyParts.push(
          `<g transform="translate(${fmt(cb.label.x)}, ${fmt(cb.label.y)}) rotate(90)">${inner}</g>`
        );
      }
    }
  }

  // Timeline execution blocks, dependency arrows, and epoch markers
  if (sysPlot.timeline) {
    for (const blk of sysPlot.timeline.blocks) {
      const blkFill = ensureHatchFill(100 + blk.index, blk.fill, blk.hatch);
      const dashAttr = blk.dashed ? ' stroke-dasharray="3 2"' : '';
      bodyParts.push(
        `<rect x="${fmt(blk.x)}" y="${fmt(blk.y)}" width="${fmt(blk.width)}" height="${fmt(blk.height)}" fill="${blkFill}" stroke="${SYS_INK_PRIMARY}" stroke-width="0.9"${dashAttr}/>`
      );
      if (blk.label) {
        const txtFill = isDarkHexColor(blk.fill) && blk.hatch === 'solid' ? '#FFFFFF' : SYS_INK_PRIMARY;
        bodyParts.push(
          renderRichLineSvg(blk.label, blk.x + blk.width / 2, blk.y + blk.height / 2, {
            fontSize: blk.labelFontSize,
            fontFamily: SYS_SANS_FONT,
            fontWeight: 700,
            fill: txtFill,
            align: 'center',
          })
        );
      }
    }

    // Cross-lane dependency arrows with crisp inline arrowheads
    for (const dep of sysPlot.timeline.dependencies) {
      const dx = dep.x2 - dep.x1;
      const dy = dep.y2 - dep.y1;
      const dist = Math.hypot(dx, dy);
      if (dist < 1) continue;
      const ux = dx / dist;
      const uy = dy / dist;
      const headLen = 5.5;
      const halfW = 2.4;
      const lineEndX = dep.x2 - ux * (headLen * 0.7);
      const lineEndY = dep.y2 - uy * (headLen * 0.7);
      const dashAttr = dep.dash ? ` stroke-dasharray="${dep.dash}"` : '';
      bodyParts.push(
        `<line x1="${fmt(dep.x1)}" y1="${fmt(dep.y1)}" x2="${fmt(lineEndX)}" y2="${fmt(lineEndY)}" stroke="#1A1A1A" stroke-width="1.0"${dashAttr}/>`
      );
      const bx = dep.x2 - ux * headLen;
      const by = dep.y2 - uy * headLen;
      const px = -uy * halfW;
      const py = ux * halfW;
      bodyParts.push(
        `<polygon points="${fmt(dep.x2)},${fmt(dep.y2)} ${fmt(bx + px)},${fmt(by + py)} ${fmt(bx - px)},${fmt(by - py)}" fill="#1A1A1A" stroke="none"/>`
      );
    }

    // Vertical epoch / barrier markers
    for (const mk of sysPlot.timeline.markers) {
      const dashAttr = mk.dash ? ` stroke-dasharray="${mk.dash}"` : '';
      bodyParts.push(
        `<line x1="${fmt(mk.x)}" y1="${fmt(mk.y1)}" x2="${fmt(mk.x)}" y2="${fmt(mk.y2)}" stroke="${mk.color}" stroke-width="1.1"${dashAttr}/>`
      );
      if (mk.label && mk.labelRect) {
        const lr = mk.labelRect;
        bodyParts.push(
          `<rect x="${fmt(lr.x)}" y="${fmt(lr.y)}" width="${fmt(lr.width)}" height="${fmt(lr.height)}" fill="#FFFFFF" stroke="${mk.color}" stroke-width="0.65"/>`
        );
        bodyParts.push(
          renderRichLineSvg(mk.label, lr.x + lr.width / 2, lr.y + lr.height / 2, {
            fontSize: 8.2,
            fontFamily: SYS_SANS_FONT,
            fontWeight: 700,
            fill: mk.color,
            align: 'center',
          })
        );
      }
    }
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

  // 4-spine closed box frame (line/scatter/timeline/heatmap) or 2-spine L-frame (bars) + ticks
  bodyParts.push(
    `<path d="${sysPlot.axesPath}" fill="none" stroke="${SYS_INK_PRIMARY}" stroke-width="0.95"/>`
  );
  if (sysPlot.ticksPath) {
    bodyParts.push(
      `<path d="${sysPlot.ticksPath}" fill="none" stroke="${SYS_INK_PRIMARY}" stroke-width="0.85"/>`
    );
  }

  // In-Plot Zoomed Inset Box (IEEE TC / OSDI)
  if (sysPlot.inset) {
    const ins = sysPlot.inset;
    const hr = ins.highlightRect;
    const or = ins.outerRect;
    const pr = ins.plotRect;
    const clipId = `${idPrefix}inset-clip`;

    defsParts.push(
      `<clipPath id="${escapeXml(clipId)}"><rect x="${fmt(pr.x)}" y="${fmt(pr.y)}" width="${fmt(pr.width)}" height="${fmt(pr.height)}"/></clipPath>`
    );

    // Highlight box on main plot
    bodyParts.push(
      `<rect x="${fmt(hr.x)}" y="${fmt(hr.y)}" width="${fmt(hr.width)}" height="${fmt(hr.height)}" fill="none" stroke="#444444" stroke-width="0.85" stroke-dasharray="3.5 2.5"/>`
    );

    // Two dashed projection rays connecting highlight box to inset card
    for (const ray of ins.rays) {
      bodyParts.push(
        `<line x1="${fmt(ray.x1)}" y1="${fmt(ray.y1)}" x2="${fmt(ray.x2)}" y2="${fmt(ray.y2)}" stroke="#666666" stroke-width="0.8" stroke-dasharray="3 2"/>`
      );
    }

    // Opaque white inset card
    bodyParts.push(
      `<rect x="${fmt(or.x)}" y="${fmt(or.y)}" width="${fmt(or.width)}" height="${fmt(or.height)}" fill="#FFFFFF" stroke="#666666" stroke-width="0.6"/>`
    );

    // Clipped inset data traces & markers
    const clippedParts: string[] = [];
    for (const tr of ins.traces) {
      for (const band of tr.bands) {
        clippedParts.push(
          `<path d="${band}" fill="${tr.bandFill}" fill-opacity="0.16" stroke="none"/>`
        );
      }
      if (tr.line) {
        const dashAttr = tr.dash ? ` stroke-dasharray="${tr.dash}"` : '';
        clippedParts.push(
          `<path d="${tr.line}" fill="none" stroke="${tr.stroke}" stroke-width="1.35" stroke-linejoin="miter"${dashAttr}/>`
        );
      }
    }
    for (const sym of ins.symbols) {
      clippedParts.push(
        renderMarkerGlyph(sym.x, sym.y, sym.radius, sym.marker, sym.fill, sym.stroke, sym.hollow)
      );
    }
    bodyParts.push(`<g clip-path="url(#${escapeXml(clipId)})">${clippedParts.join('')}</g>`);

    // Crisp 0.9px #000000 4-spine inset sub-plot frame + miniature ticks
    bodyParts.push(
      `<rect x="${fmt(pr.x)}" y="${fmt(pr.y)}" width="${fmt(pr.width)}" height="${fmt(pr.height)}" fill="none" stroke="${SYS_INK_PRIMARY}" stroke-width="0.9"/>`
    );
    if (ins.ticksPath) {
      bodyParts.push(
        `<path d="${ins.ticksPath}" fill="none" stroke="${SYS_INK_PRIMARY}" stroke-width="0.75"/>`
      );
    }
    for (const xt of ins.xTicks) {
      bodyParts.push(
        renderRichLineSvg(xt.text, xt.x, xt.y, {
          fontSize: 7.4,
          fontFamily: SYS_SERIF_FONT,
          fontWeight: 400,
          fill: SYS_INK_PRIMARY,
          align: 'center',
        })
      );
    }
    for (const yt of ins.yTicks) {
      bodyParts.push(
        renderRichLineSvg(yt.text, yt.x, yt.y, {
          fontSize: 7.4,
          fontFamily: SYS_SERIF_FONT,
          fontWeight: 400,
          fill: SYS_INK_PRIMARY,
          align: 'center',
        }).replace('text-anchor="middle"', 'text-anchor="end"')
      );
    }
    if (ins.label) {
      bodyParts.push(
        renderRichLineSvg(ins.label.text, ins.label.x, ins.label.y, {
          fontSize: 7.8,
          fontFamily: SYS_SANS_FONT,
          fontWeight: 700,
          fill: SYS_INK_PRIMARY,
          align: 'center',
        })
      );
    }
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

  // Upright direction-of-goodness cue (pure vector arrow + IEEE sans)
  if (sysPlot.betterCue) {
    const c = sysPlot.betterCue;
    const arrowPath =
      c.dir === 'higher'
        ? `M${fmt(c.arrowX)} ${fmt(c.y + 3)} V${fmt(c.y - 2.8)} M${fmt(c.arrowX - 2.1)} ${fmt(c.y - 0.5)} L${fmt(c.arrowX)} ${fmt(c.y - 3)} L${fmt(c.arrowX + 2.1)} ${fmt(c.y - 0.5)}`
        : `M${fmt(c.arrowX)} ${fmt(c.y - 3)} V${fmt(c.y + 2.8)} M${fmt(c.arrowX - 2.1)} ${fmt(c.y + 0.5)} L${fmt(c.arrowX)} ${fmt(c.y + 3)} L${fmt(c.arrowX + 2.1)} ${fmt(c.y + 0.5)}`;
    bodyParts.push(
      `<path d="${arrowPath}" fill="none" stroke="${SYS_INK_MUTED}" stroke-width="0.9" stroke-linecap="round" stroke-linejoin="round"/>`
    );
    bodyParts.push(
      renderRichLineSvg(c.text, c.textX, c.y, {
        fontSize: 8.2,
        fontFamily: SYS_SANS_FONT,
        fontWeight: 500,
        fill: SYS_INK_MUTED,
        align: 'left',
      })
    );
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
