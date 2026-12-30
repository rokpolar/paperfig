/** Seaborn / Matplotlib style plot engine: darkgrid by default, despined white when grid is false. */
import { fmt, measureRichLine, renderRichLineSvg } from '../../core/math';
import type { PlotSpec, SemanticRole } from '../../core/schema';
import { FONT, PLOT_PALETTE, TEXT } from './tokens';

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

export function layoutPlot(p: PlotSpec): { width: number; height: number; body: string } {
  const isBar = p.kind === 'bar' || p.kind === 'grouped-bar';
  const horizontal = isBar && p.orientation === 'horizontal';
  const dark = p.grid !== false;
  const fmtY = formatter(p.yFormat, p.yUnit);
  const fmtX = formatter(undefined, p.xUnit);

  const series = p.kind === 'bar'
    ? [{ name: '', color: PLOT_PALETTE[0] }]
    : p.series.map((s, i) => ({ name: s.name, color: (s.role && roleColor[s.role]) ?? PLOT_PALETTE[i % PLOT_PALETTE.length] }));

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
  const top = 14 + (legend && p.legend === 'top' ? legendRows.length * 17 + 4 : 0) + (p.significance?.length ?? 0) * 18;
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
        const color = bar ? (bar.role && roleColor[bar.role]) ?? (bar.highlight ? PLOT_PALETTE[1] : s.color) : s.color;
        const at = catCenter(ci) - groupW / 2 + si * barW;
        const end = val.map(Math.max(val.min, Math.min(val.max, v)));
        const [lo, size] = [Math.min(base, end), Math.abs(end - base)];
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

  return { width: Math.ceil(W), height: Math.ceil(H), body: out.join('\n') };
}
