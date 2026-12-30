import type { DiagramSpec, PanelSpec, PlotSpec } from './schema';

export interface CorrectnessAuditReport {
  /** Hard scientific-visualization correctness failures (cause `paperfig check` to fail). */
  violations: string[];
  /** Advisory publication-hygiene suggestions (do not fail build, guide higher fidelity). */
  suggestions: string[];
}

const GENERIC_COMPARATOR_RE =
  /^(?:baseline(?:\s*\d+)?|previous(?:\s+method)?|prior(?:\s+work|\s+method)?|method\s*(?:[a-z]|\d+)|model\s*(?:[a-z]|\d+)|competitor(?:\s*\d+)?)$/i;

const HYPE_BUZZWORD_RE =
  /\b(?:revolutionary|next-gen|next\s+generation|blazing\s+fast|game-changing|groundbreaking|unprecedented|cutting-edge|seamless|supercharged|magical)\b/i;

const NAMED_RGB: Record<string, [number, number, number]> = {
  red: [255, 0, 0],
  crimson: [220, 20, 60],
  firebrick: [178, 34, 34],
  darkred: [139, 0, 0],
  scarlet: [255, 36, 0],
  green: [0, 128, 0],
  lime: [0, 255, 0],
  limegreen: [50, 205, 50],
  forestgreen: [34, 139, 34],
  darkgreen: [0, 100, 0],
  seagreen: [46, 139, 87],
  emerald: [80, 200, 120],
};

function parseColorToRgb(color: string): [number, number, number] | null {
  const s = color.trim();
  const named = NAMED_RGB[s.toLowerCase()];
  if (named) return named;
  if (s.startsWith('#')) {
    const hex = s.slice(1);
    if (hex.length === 3 || hex.length === 4) {
      return [
        parseInt(hex[0] + hex[0], 16),
        parseInt(hex[1] + hex[1], 16),
        parseInt(hex[2] + hex[2], 16),
      ];
    }
    if (hex.length === 6 || hex.length === 8) {
      return [
        parseInt(hex.slice(0, 2), 16),
        parseInt(hex.slice(2, 4), 16),
        parseInt(hex.slice(4, 6), 16),
      ];
    }
    return null;
  }
  const rgbMatch = s.match(
    /^rgba?\(\s*(\d{1,3})\s*[,\s]\s*(\d{1,3})\s*[,\s]\s*(\d{1,3})(?:\s*[,/]\s*[\d.%]+)?\s*\)$/i
  );
  if (rgbMatch) {
    return [Number(rgbMatch[1]), Number(rgbMatch[2]), Number(rgbMatch[3])];
  }
  return null;
}

function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = 0;
  if (max === rn) h = ((gn - bn) / d + (gn < bn ? 6 : 0)) * 60;
  else if (max === gn) h = ((bn - rn) / d + 2) * 60;
  else h = ((rn - gn) / d + 4) * 60;
  return [h, s, l];
}

function hasRedGreenConflict(colors: string[]): boolean {
  let hasRed = false;
  let hasGreen = false;
  for (const c of colors) {
    const rgb = parseColorToRgb(c);
    if (!rgb) continue;
    const [h, s, l] = rgbToHsl(...rgb);
    if (s < 0.45 || l < 0.15 || l > 0.8) continue;
    if (h <= 18 || h >= 342) hasRed = true;
    else if (h >= 92 && h <= 152) hasGreen = true;
  }
  return hasRed && hasGreen;
}

function checkPlotCorrectness(
  plot: PlotSpec,
  inheritedEntityColors: Record<string, string> | undefined,
  prefix: string,
  violations: string[],
  suggestions: string[]
): void {
  // 1. Hard rule: never draw filled bars on a log-scaled value axis (figure-style §3.3 / §8).
  // Note: PaperFig binds bar values to `yScale` for both vertical and horizontal bars.
  if (plot.kind === 'bar' || plot.kind === 'grouped-bar') {
    if (plot.yScale === 'log') {
      violations.push(
        `${prefix}Filled bars on a log-scaled value axis distort zero-based bar lengths; use a linear axis or switch to a line/scatter plot.`
      );
    }
  }

  // 2. Hard rule: diverging heatmap explicit valueDomain must be symmetric around semantic zero (§4.4 / §8)
  if (plot.kind === 'heatmap' && plot.palette === 'diverging' && plot.valueDomain) {
    const [lo, hi] = plot.valueDomain;
    const mag = Math.max(Math.abs(lo), Math.abs(hi));
    if (!(lo < 0 && hi > 0) || Math.abs(Math.abs(lo) - Math.abs(hi)) > 1e-6 * mag) {
      const bound = mag || 1;
      violations.push(
        `${prefix}Diverging heatmap valueDomain [${lo}, ${hi}] is not centered at semantic 0; use symmetric bounds [-${bound}, ${bound}] (or switch to palette: sequential for one-sided data).`
      );
    }
  }

  // 3. Label economy ceiling (§2.2): count narrative annotations beyond axes/ticks
  const narrativeCount = (plot.annotations?.length ?? 0) + (plot.significance?.length ?? 0);
  if (narrativeCount > 6) {
    suggestions.push(
      `${prefix}Plot has ${narrativeCount} narrative annotations/brackets (recommended ceiling <= 6); move secondary context to the figure caption.`
    );
  }
  if (plot.kind === 'bar' && plot.showValues && plot.bars.length > 8) {
    suggestions.push(
      `${prefix}Bar chart shows value labels on ${plot.bars.length} bars (> 8); consider disabling showValues to avoid clutter.`
    );
  } else if (
    plot.kind === 'grouped-bar' &&
    plot.showValues &&
    plot.categories.length * plot.series.length > 8
  ) {
    suggestions.push(
      `${prefix}Grouped bar chart shows value labels on ${plot.categories.length * plot.series.length} bars (> 8); consider disabling showValues to avoid clutter.`
    );
  }

  // 4. Generic comparator names (§2.1 / §5.6)
  const comparatorNames: string[] = [];
  if (plot.kind === 'bar') {
    for (const b of plot.bars) comparatorNames.push(b.label);
  } else if (plot.kind === 'grouped-bar' || plot.kind === 'line' || plot.kind === 'scatter') {
    for (const s of plot.series) comparatorNames.push(s.name);
  }
  const genericFound = comparatorNames.filter((name) => GENERIC_COMPARATOR_RE.test(name.trim()));
  if (genericFound.length > 0) {
    suggestions.push(
      `${prefix}Generic comparator label(s) (${genericFound.map((n) => `"${n}"`).join(', ')}); name the concrete method (e.g. "vLLM", "Cross-Attention") instead of a bare role word.`
    );
  }

  // 5. Red-green CVD safety on effective custom plot colors (§4.5 / §8)
  const mergedMap = { ...(inheritedEntityColors ?? {}), ...(plot.entityColors ?? {}) };
  const customColors: string[] = [];
  if (plot.kind === 'bar') {
    for (const b of plot.bars) {
      const c =
        b.color ??
        (Object.prototype.hasOwnProperty.call(mergedMap, b.label) ? mergedMap[b.label] : undefined);
      if (c) customColors.push(c);
    }
  } else if (plot.kind === 'grouped-bar' || plot.kind === 'line' || plot.kind === 'scatter') {
    for (const s of plot.series) {
      const c =
        s.color ??
        (Object.prototype.hasOwnProperty.call(mergedMap, s.name) ? mergedMap[s.name] : undefined);
      if (c) customColors.push(c);
    }
  } else if (plot.kind === 'timeline') {
    for (const blk of plot.blocks) if (blk.color) customColors.push(blk.color);
  }
  if (hasRedGreenConflict(customColors)) {
    suggestions.push(
      `${prefix}Custom plot colors contain a saturated red/green pair; prefer colorblind-safe Okabe-Ito or blue/orange contrast.`
    );
  }
}

function checkTextHype(
  texts: Array<{ where: string; value?: string }>,
  prefix: string,
  suggestions: string[]
): void {
  for (const item of texts) {
    if (!item.value) continue;
    const m = item.value.match(HYPE_BUZZWORD_RE);
    if (m) {
      suggestions.push(
        `${prefix}${item.where} contains promotional buzzword "${m[0]}"; prefer neutral scientific wording.`
      );
    }
  }
}

function checkDiagramElements(
  nodes: DiagramSpec['nodes'],
  tracks: DiagramSpec['tracks'],
  entityColors: Record<string, string> | undefined,
  prefix: string,
  suggestions: string[]
): void {
  const customColors: string[] = [];
  for (const n of nodes) {
    const mapped =
      n.color ??
      (entityColors && Object.prototype.hasOwnProperty.call(entityColors, n.label)
        ? entityColors[n.label]
        : entityColors && Object.prototype.hasOwnProperty.call(entityColors, n.id)
          ? entityColors[n.id]
          : undefined);
    if (mapped) customColors.push(mapped);
  }
  for (const t of tracks ?? []) if (t.color) customColors.push(t.color);
  if (hasRedGreenConflict(customColors)) {
    suggestions.push(
      `${prefix}Custom colors include a saturated red/green contrast pair; prefer colorblind-safe roles or blue/orange accents.`
    );
  }
}

/**
 * Domain-independent scientific visualization correctness & hygiene auditor
 * (grounded in Peng Sida / figure-style §1–§8 & WritingAIPaper anti-hype rules).
 */
export function auditVisualizationCorrectness(spec: DiagramSpec): CorrectnessAuditReport {
  const violations: string[] = [];
  const suggestions: string[] = [];

  checkTextHype(
    [
      { where: 'Title', value: spec.title },
      { where: 'Subtitle', value: spec.subtitle },
    ],
    '',
    suggestions
  );

  if (spec.panels?.length) {
    for (let i = 0; i < spec.panels.length; i++) {
      const p: PanelSpec = spec.panels[i];
      const pid = p.id ?? `panel_${i + 1}`;
      const prefix = `[${pid}] `;
      const mergedColors =
        spec.entityColors || p.entityColors
          ? { ...(spec.entityColors ?? {}), ...(p.entityColors ?? {}) }
          : undefined;
      checkTextHype(
        [
          { where: 'Panel title', value: p.title },
          { where: 'Panel subtitle', value: p.subtitle },
        ],
        prefix,
        suggestions
      );
      if (p.plot) {
        checkPlotCorrectness(p.plot, mergedColors, prefix, violations, suggestions);
      } else {
        checkDiagramElements(p.nodes, p.tracks, mergedColors, prefix, suggestions);
      }
    }
  } else if (spec.plot) {
    checkPlotCorrectness(spec.plot, spec.entityColors, '', violations, suggestions);
  } else {
    checkDiagramElements(spec.nodes, spec.tracks, spec.entityColors, '', suggestions);
  }

  return { violations, suggestions };
}
