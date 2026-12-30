import { renderPlotBodySvg, renderPlotFrameTextSvg, svgIdPrefix } from './plot';
import { renderPanelChromeSvg, renderSystemPanelChromeSvg } from './panels';
import { getDesignSystem } from '../systems';
export { renderPlotBodySvg } from './plot';
import {
  CardStyle,
  DiagramLayout,
  PositionedEdge,
  PositionedGroup,
  PositionedNode,
  SemanticRole,
  ThemeId,
} from './schema';
import { edgeCrossesRect } from './layout';
import { getTheme, RolePalette, ThemeDefinition } from './themes';
import {
  DETAIL_FONT_SIZE,
  isTensorShape,
  measureNodeContent,
  SUB_FONT_SIZE,
  TAG_FONT_SIZE,
  TAG_GAP,
} from './content';
import { baselineFor, escapeXml, fmt, fontKindOf, measureRichLine, parseRichSegments, renderRichLineSvg } from './math';
import { renderIconSvg } from './icons';

export interface RenderOptions {
  idPrefix?: string;
  themeOverride?: ThemeId;
  cardStyleOverride?: CardStyle;
  transparent?: boolean;
  interactive?: boolean;
  selectedId?: string | null;
  selectedType?: 'node' | 'group' | 'edge' | null;
  cleanForExport?: boolean;
  inlineArrowheads?: boolean;
}

/** SVG 1.1 paint: rgba() is not valid there (Illustrator paints it solid black), so split out the alpha. */
function paintAttr(attr: 'fill' | 'stroke', color: string): string {
  const m = color.match(/^rgba\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)[\s,/]+([\d.]+)\s*\)$/);
  if (!m) return `${attr}="${escapeXml(color)}"`;
  const hex = [m[1], m[2], m[3]].map((c) => Number(c).toString(16).padStart(2, '0')).join('');
  return `${attr}="#${hex}" ${attr}-opacity="${m[4]}"`;
}

/** Ids are scoped by theme so light and dark SVGs can be inlined on the same page. */
function markerId(theme: ThemeDefinition, key: string, end: 'start' | 'end', prefix = ''): string {
  return `${svgIdPrefix(prefix)}pf-${theme.id}-arrow-${key}${end === 'start' ? '-start' : ''}`;
}

function getRolePalette(theme: ThemeDefinition, role: SemanticRole): RolePalette {
  return theme.roles[role] ?? theme.roles.neutral;
}

/** Deterministic PRNG from string seed for organic sketch strokes (zero jitter on re-render). */
function makeSeededRand(seedStr: string): () => number {
  let h = 2166136261;
  for (let i = 0; i < seedStr.length; i++) {
    h ^= seedStr.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return () => {
    h += 0x6d2b79f5;
    let t = Math.imul(h ^ (h >>> 15), 1 | h);
    t ^= t + Math.imul(t ^ (t >>> 7), 61 | t);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function sketchLinePath(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  rand: () => number,
  amp = 1.6
): string {
  const mx = (x1 + x2) / 2 + (rand() - 0.5) * amp * 2;
  const my = (y1 + y2) / 2 + (rand() - 0.5) * amp * 2;
  return `Q ${fmt(mx)} ${fmt(my)} ${fmt(x2)} ${fmt(y2)}`;
}

function buildSketchRectOutline(
  x: number,
  y: number,
  w: number,
  h: number,
  seed: string,
  amp = 1.4
): string {
  const rand = makeSeededRand(seed);
  const j = () => (rand() - 0.5) * amp;
  const x1 = x + j();
  const y1 = y + j();
  const x2 = x + w + j();
  const y2 = y + j();
  const x3 = x + w + j();
  const y3 = y + h + j();
  const x4 = x + j();
  const y4 = y + h + j();

  return (
    `M ${fmt(x1)} ${fmt(y1)} ` +
    sketchLinePath(x1, y1, x2, y2, rand, amp) +
    ' ' +
    sketchLinePath(x2, y2, x3, y3, rand, amp) +
    ' ' +
    sketchLinePath(x3, y3, x4, y4, rand, amp) +
    ' ' +
    sketchLinePath(x4, y4, x1, y1, rand, amp)
  );
}

/** Pure SVG path for a top-rounded band (header-band / editorial top bar) without clipPath IDs. */
function topRoundedRectPath(x: number, y: number, w: number, h: number, r: number): string {
  const cr = Math.min(r, w / 2, h);
  return (
    `M ${fmt(x)} ${fmt(y + h)} ` +
    `L ${fmt(x)} ${fmt(y + cr)} ` +
    `Q ${fmt(x)} ${fmt(y)} ${fmt(x + cr)} ${fmt(y)} ` +
    `L ${fmt(x + w - cr)} ${fmt(y)} ` +
    `Q ${fmt(x + w)} ${fmt(y)} ${fmt(x + w)} ${fmt(y + cr)} ` +
    `L ${fmt(x + w)} ${fmt(y + h)} Z`
  );
}

/** Pure SVG path for a left-rounded vertical accent bar (`left-accent` card chrome). */
function leftAccentBarPath(x: number, y: number, barW: number, h: number, r: number): string {
  const cr = Math.min(r, barW, h / 2);
  return (
    `M ${fmt(x + barW)} ${fmt(y)} ` +
    `L ${fmt(x + cr)} ${fmt(y)} ` +
    `Q ${fmt(x)} ${fmt(y)} ${fmt(x)} ${fmt(y + cr)} ` +
    `L ${fmt(x)} ${fmt(y + h - cr)} ` +
    `Q ${fmt(x)} ${fmt(y + h)} ${fmt(x + cr)} ${fmt(y + h)} ` +
    `L ${fmt(x + barW)} ${fmt(y + h)} Z`
  );
}

function hatchPatternId(theme: ThemeDefinition, kind: 'diag' | 'cross' | 'dots', prefix = ''): string {
  return `${svgIdPrefix(prefix)}pf-${theme.id}-hatch-${kind}`;
}

function hatchKindForRole(role: SemanticRole): 'diag' | 'cross' | 'dots' | null {
  if (role === 'encoder' || role === 'freeze') return 'diag';
  if (role === 'attention' || role === 'loss') return 'cross';
  if (role === 'decoder' || role === 'memory' || role === 'accent') return 'dots';
  return null;
}

function buildMarkerDefs(
  theme: ThemeDefinition,
  edges: PositionedEdge[],
  prefix = '',
  includeBgPattern = true,
  includeHatches = false
): string {
  const markers = new Map<string, string>();
  const arrowStyle = theme.arrowStyle ?? 'stealth';
  for (const { spec } of edges) {
    if (spec.arrow === 'none') continue;
    const key = spec.role ?? 'default';
    const color = spec.role ? getRolePalette(theme, spec.role).stroke : theme.edgeColor;
    // Two explicit markers instead of SVG2-only orient="auto-start-reverse"
    for (const end of spec.arrow === 'both' ? (['end', 'start'] as const) : (['end'] as const)) {
      const id = markerId(theme, key, end, prefix);
      if (arrowStyle === 'chevron') {
        const [refX, d] =
          end === 'end'
            ? ['8.0', 'M 2.0 1.8 L 8.2 5 L 2.0 8.2']
            : ['2.0', 'M 8.0 1.8 L 1.8 5 L 8.0 8.2'];
        markers.set(
          id,
          `<marker id="${id}" viewBox="0 0 10 10" refX="${refX}" refY="5" markerWidth="6.5" markerHeight="6.5" orient="auto">` +
            `<path d="${d}" fill="none" stroke="${color}" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round"/>` +
            `</marker>`
        );
      } else if (arrowStyle === 'latex') {
        const [refX, d] =
          end === 'end'
            ? ['8.8', 'M 0.5 2.1 L 9.4 5 L 0.5 7.9 z']
            : ['1.2', 'M 9.5 2.1 L 0.6 5 L 9.5 7.9 z'];
        markers.set(
          id,
          `<marker id="${id}" viewBox="0 0 10 10" refX="${refX}" refY="5" markerWidth="6.2" markerHeight="6.2" orient="auto">` +
            `<path d="${d}" fill="${color}"/>` +
            `</marker>`
        );
      } else {
        const [refX, d] =
          end === 'end'
            ? ['8.4', 'M 0.6 1.8 L 9.2 5 L 0.6 8.2 L 2.8 5 z']
            : ['1.6', 'M 9.4 1.8 L 0.8 5 L 9.4 8.2 L 7.2 5 z'];
        markers.set(
          id,
          `<marker id="${id}" viewBox="0 0 10 10" refX="${refX}" refY="5" markerWidth="6" markerHeight="6" orient="auto">` +
            `<path d="${d}" fill="${color}"/>` +
            `</marker>`
        );
      }
    }
  }

  let hatchDefs = '';
  if (includeHatches && theme.nodeChrome === 'hatched') {
    const ink = theme.edgeColor;
    hatchDefs =
      `<pattern id="${hatchPatternId(theme, 'diag', prefix)}" width="7" height="7" patternUnits="userSpaceOnUse">` +
      `<path d="M -1 7 L 7 -1 M 0 8 L 8 0" fill="none" stroke="${ink}" stroke-opacity="0.11" stroke-width="0.8"/>` +
      `</pattern>` +
      `<pattern id="${hatchPatternId(theme, 'cross', prefix)}" width="7" height="7" patternUnits="userSpaceOnUse">` +
      `<path d="M 0 7 L 7 0 M 0 0 L 7 7" fill="none" stroke="${ink}" stroke-opacity="0.10" stroke-width="0.7"/>` +
      `</pattern>` +
      `<pattern id="${hatchPatternId(theme, 'dots', prefix)}" width="6" height="6" patternUnits="userSpaceOnUse">` +
      `<circle cx="3" cy="3" r="0.75" fill="${ink}" fill-opacity="0.16"/>` +
      `</pattern>`;
  }

  let bgPattern = '';
  const patColor = theme.patternColor ?? theme.gridColor;
  if (includeBgPattern && theme.canvasPattern === 'grid' && patColor) {
    bgPattern =
      `<pattern id="${svgIdPrefix(prefix)}pf-${theme.id}-bg-pattern" width="24" height="24" patternUnits="userSpaceOnUse">` +
      `<path d="M 24 0 L 0 0 0 24" fill="none" ${paintAttr('stroke', patColor)} stroke-width="1"/>` +
      `</pattern>`;
  } else if (includeBgPattern && theme.canvasPattern === 'dots' && patColor) {
    bgPattern =
      `<pattern id="${svgIdPrefix(prefix)}pf-${theme.id}-bg-pattern" width="20" height="20" patternUnits="userSpaceOnUse">` +
      `<circle cx="2" cy="2" r="1.15" ${paintAttr('fill', patColor)}/>` +
      `</pattern>`;
  }

  return `<defs>${[...markers.values()].join('')}${hatchDefs}${bgPattern}</defs>`;
}

function renderGroup(
  group: PositionedGroup,
  theme: ThemeDefinition,
  cardStyle: CardStyle,
  opts: RenderOptions
): string {
  const { spec, x, y, width, height } = group;
  const pal = getRolePalette(theme, spec.role);
  const isSelected = Boolean(
    opts.interactive && opts.selectedType === 'group' && opts.selectedId === spec.id
  );
  const groupChrome = theme.groupChrome ?? 'box';
  const radius =
    groupChrome === 'legend-border' || groupChrome === 'top-rule' || theme.borderRadius === 0
      ? 0
      : groupChrome === 'soft-zone'
        ? 10
        : Math.max(4, theme.borderRadius + 1);

  const strokeDash =
    spec.style === 'dashed'
      ? 'stroke-dasharray="4.5,3.2"'
      : spec.style === 'subtle'
        ? 'stroke-dasharray="2,2.8"'
        : '';
  const strokeWidth = isSelected ? 2.0 : spec.style === 'solid' ? 1.05 : 0.95;
  const strokeColor = isSelected ? '#2563EB' : pal.groupBorder;
  const fillOpacity =
    cardStyle === 'sketch'
      ? '0.42'
      : theme.category === 'paper'
        ? spec.style === 'subtle'
          ? '0.35'
          : '0.52'
        : spec.style === 'subtle'
          ? '0.48'
          : '0.68';

  const dataAttrs = opts.cleanForExport
    ? ''
    : ` data-pf-type="group" data-pf-id="${escapeXml(spec.id)}"`;

  const parts: string[] = [];
  parts.push(`<g${dataAttrs}>`);

  if (cardStyle === 'sketch') {
    const outline = buildSketchRectOutline(x, y, width, height, `g:${spec.id}`, 1.7);
    parts.push(
      `<rect x="${fmt(x)}" y="${fmt(y)}" width="${fmt(width)}" height="${fmt(
        height
      )}" rx="${radius}" fill="${pal.groupBg}" fill-opacity="${fillOpacity}" stroke="none"/>`
    );
    parts.push(
      `<path d="${outline}" fill="none" stroke="${strokeColor}" stroke-width="${fmt(
        strokeWidth + 0.25
      )}" stroke-linecap="round" stroke-linejoin="round" ${strokeDash}/>`
    );
  } else if (groupChrome === 'top-rule') {
    // MIT Press / Swiss monograph: open hairline section rule at top, NO enclosing box cage
    parts.push(
      `<line x1="${fmt(x)}" y1="${fmt(y + 24)}" x2="${fmt(x + width)}" y2="${fmt(y + 24)}" stroke="${
        isSelected ? '#2563EB' : theme.edgeColor
      }" stroke-opacity="${spec.style === 'dashed' ? '0.45' : '0.8'}" stroke-width="0.9" ${strokeDash}/>`
    );
  } else if (groupChrome === 'soft-zone') {
    // NeurIPS / DiT / DPO modern ML style: borderless neutral light-gray rounded zone
    parts.push(
      `<rect x="${fmt(x)}" y="${fmt(y)}" width="${fmt(width)}" height="${fmt(
        height
      )}" rx="${radius}" ry="${radius}" fill="${pal.groupBg}" fill-opacity="0.92" stroke="none"/>`
    );
  } else if (groupChrome === 'band') {
    // Nature / TopoFormer editorial: crisp open tinted band (rx=0 when borderRadius=0)
    parts.push(
      `<rect x="${fmt(x)}" y="${fmt(y)}" width="${fmt(width)}" height="${fmt(
        height
      )}" rx="${radius}" ry="${radius}" fill="${pal.groupBg}" fill-opacity="0.72" stroke="none"/>`
    );
  } else if (groupChrome === 'legend-border') {
    // IEEE / IEC schematic frame: sharp 90° border starting at y + 10 so title breaks the top edge
    parts.push(
      `<rect x="${fmt(x)}" y="${fmt(y + 10)}" width="${fmt(width)}" height="${fmt(
        Math.max(12, height - 10)
      )}" fill="none" stroke="${isSelected ? '#2563EB' : theme.edgeColor}" stroke-opacity="0.75" stroke-width="${
        isSelected ? 2.0 : 0.9
      }" ${strokeDash}/>`
    );
  } else {
    parts.push(
      `<rect x="${fmt(x)}" y="${fmt(y)}" width="${fmt(width)}" height="${fmt(
        height
      )}" rx="${radius}" ry="${radius}" fill="${pal.groupBg}" fill-opacity="${fillOpacity}" stroke="${strokeColor}" stroke-width="${strokeWidth}" ${strokeDash}/>`
    );
  }

  parts.push(`</g>`);
  return parts.join('');
}

/**
 * Group titles are painted after the edges, on a small plate when an edge runs underneath,
 * so a connector entering the group can never strike through its title.
 */
function renderGroupHeader(
  group: PositionedGroup,
  edges: PositionedEdge[],
  theme: ThemeDefinition,
  opts: RenderOptions
): string {
  const { spec, x, y, width } = group;
  const pal = getRolePalette(theme, spec.role);
  const groupChrome = theme.groupChrome ?? 'box';
  const kind = fontKindOf(theme.fontFamily);
  const parts: string[] = [
    opts.cleanForExport ? '<g>' : `<g data-pf-type="group" data-pf-id="${escapeXml(spec.id)}">`,
  ];

  if (groupChrome === 'legend-border') {
    // Classic IEEE schematic legend interrupting the top border line at y + 10
    const titleW = measureRichLine(spec.label, 11, true, kind).width;
    parts.push(
      `<rect x="${fmt(x + 9)}" y="${fmt(y + 2)}" width="${fmt(titleW + 10)}" height="16" fill="${theme.background}" stroke="none"/>`
    );
    parts.push(
      renderRichLineSvg(spec.label, x + 14, y + 10, {
        fontSize: 11,
        fontFamily: theme.fontFamily,
        fontWeight: 600,
        fill: theme.titleColor,
        align: 'left',
      })
    );
    if (spec.badge) {
      const bw = measureRichLine(spec.badge, 10, true, 'mono').width;
      parts.push(
        `<rect x="${fmt(x + width - bw - 16)}" y="${fmt(y + 2)}" width="${fmt(bw + 10)}" height="16" fill="${theme.background}" stroke="none"/>`
      );
      parts.push(
        `<text x="${fmt(x + width - 11)}" y="${fmt(baselineFor(y + 10, 10))}" text-anchor="end" font-family="${escapeXml(
          theme.monoFontFamily
        )}" font-size="10" font-weight="600" fill="${theme.titleColor}">${escapeXml(spec.badge)}</text>`
      );
    }
    parts.push(`</g>`);
    return parts.join('');
  }

  if (groupChrome === 'top-rule') {
    // MIT Press / Swiss uppercase tracked section header resting cleanly above the top rule
    const upperLabel = spec.label.includes('$') ? spec.label : spec.label.toUpperCase();
    parts.push(
      spec.label.includes('$')
        ? renderRichLineSvg(spec.label, x + 2, y + 12, {
            fontSize: 10.5,
            fontFamily: theme.fontFamily,
            fontWeight: 600,
            fill: theme.titleColor,
            align: 'left',
          })
        : `<text x="${fmt(x + 2)}" y="${fmt(baselineFor(y + 12, 10))}" text-anchor="start" font-family="${escapeXml(
            theme.fontFamily
          )}" font-size="10" font-weight="600" letter-spacing="0.9" fill="${theme.titleColor}">${escapeXml(
            upperLabel
          )}</text>`
    );
    if (spec.badge) {
      parts.push(
        `<text x="${fmt(x + width - 2)}" y="${fmt(baselineFor(y + 12, 10))}" text-anchor="end" font-family="${escapeXml(
          theme.monoFontFamily
        )}" font-size="10" font-weight="600" fill="${theme.subtitleColor}">${escapeXml(spec.badge)}</text>`
      );
    }
    parts.push(`</g>`);
    return parts.join('');
  }

  const titleBox = {
    x: x + 8,
    y: y + 9,
    width: measureRichLine(spec.label, 11.5, true, kind).width + 8,
    height: 18,
  };
  if (edges.some((e) => edgeCrossesRect(e, titleBox))) {
    parts.push(
      `<rect x="${fmt(titleBox.x)}" y="${fmt(titleBox.y)}" width="${fmt(titleBox.width)}" height="${titleBox.height}" rx="4" ry="4" fill="${pal.groupBg}"/>`
    );
  }

  parts.push(
    renderRichLineSvg(spec.label, x + 12, y + 18, {
      fontSize: 11.5,
      fontFamily: theme.fontFamily,
      fontWeight: 600,
      fill: pal.groupLabel,
      align: 'left',
    })
  );

  if (spec.badge) {
    const bw = Math.max(26, spec.badge.length * 6.5 + 12);
    const bh = 16;
    const bx = x + width - bw - 10;
    const by = y + 10;
    if (theme.category === 'paper') {
      parts.push(
        `<text x="${fmt(x + width - 12)}" y="${fmt(baselineFor(by + bh / 2, 10.5))}" text-anchor="end" font-family="${escapeXml(
          theme.monoFontFamily
        )}" font-size="10.5" font-weight="600" fill="${pal.groupLabel}">${escapeXml(spec.badge)}</text>`
      );
    } else {
      parts.push(
        `<rect x="${fmt(bx)}" y="${fmt(by)}" width="${fmt(bw)}" height="${bh}" rx="4" ry="4" fill="${pal.groupBg}" stroke="${pal.groupBorder}" stroke-width="0.9"/>`
      );
      parts.push(
        `<text x="${fmt(bx + bw / 2)}" y="${fmt(baselineFor(by + bh / 2, 9.8))}" text-anchor="middle" font-family="${escapeXml(
          theme.monoFontFamily
        )}" font-size="9.8" font-weight="600" fill="${pal.groupLabel}">${escapeXml(spec.badge)}</text>`
      );
    }
  }

  parts.push(`</g>`);
  return parts.join('');
}

function renderCardRectChrome(
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
  cardStyle: CardStyle,
  theme: ThemeDefinition,
  pal: RolePalette,
  opts: {
    fill: string;
    stroke: string;
    sw: number;
    dashAttr: string;
    hasRichBody: boolean;
    headerBandH: number;
    seed: string;
    isNote: boolean;
    role?: SemanticRole;
    idPrefix?: string;
    isSelected?: boolean;
  }
): string {
  const { fill, stroke, sw, dashAttr, hasRichBody, headerBandH, seed, isNote, role, idPrefix, isSelected } = opts;

  if (isNote) {
    if (cardStyle === 'sketch') {
      const p1 = buildSketchRectOutline(x, y, w, h, seed, 1.5);
      return (
        `<rect x="${fmt(x)}" y="${fmt(y)}" width="${fmt(w)}" height="${fmt(
          h
        )}" rx="5" fill="${fill}" fill-opacity="0.72" stroke="none"/>` +
        `<path d="${p1}" fill="none" stroke="${stroke}" stroke-width="${fmt(
          sw
        )}" stroke-dasharray="5,3.5" stroke-linecap="round"/>`
      );
    }
    return `<rect x="${fmt(x)}" y="${fmt(y)}" width="${fmt(w)}" height="${fmt(
      h
    )}" rx="5" ry="5" fill="${fill}" fill-opacity="0.78" stroke="${stroke}" stroke-width="${fmt(
      sw * 0.9
    )}" stroke-dasharray="4,3"/>`;
  }

  switch (cardStyle) {
    case 'header-band': {
      const bodyFill = hasRichBody ? theme.surfaceFill : fill;
      const bandH = Math.min(h * 0.55, Math.max(28, headerBandH));
      const bandMarkup = hasRichBody
        ? `<path d="${topRoundedRectPath(x, y, w, bandH, r)}" fill="${fill}" stroke="none"/>` +
          `<line x1="${fmt(x)}" y1="${fmt(y + bandH)}" x2="${fmt(x + w)}" y2="${fmt(
            y + bandH
          )}" stroke="${stroke}" stroke-opacity="0.32" stroke-width="1"/>`
        : '';
      return (
        `<rect x="${fmt(x)}" y="${fmt(y)}" width="${fmt(w)}" height="${fmt(
          h
        )}" rx="${r}" ry="${r}" fill="${bodyFill}" stroke="none"/>` +
        bandMarkup +
        `<rect x="${fmt(x)}" y="${fmt(y)}" width="${fmt(w)}" height="${fmt(
          h
        )}" rx="${r}" ry="${r}" fill="none" stroke="${stroke}" stroke-width="${sw}"${dashAttr}/>`
      );
    }

    case 'left-accent': {
      const barW = 4.5;
      const borderStroke = theme.surfaceBorder;
      return (
        `<rect x="${fmt(x)}" y="${fmt(y)}" width="${fmt(w)}" height="${fmt(
          h
        )}" rx="${r}" ry="${r}" fill="${theme.surfaceFill}" stroke="${borderStroke}" stroke-width="${sw}"${dashAttr}/>` +
        `<path d="${leftAccentBarPath(x, y, barW, h, r)}" fill="${stroke}" stroke="none"/>`
      );
    }

    case 'editorial': {
      const barH = 3.2;
      return (
        `<rect x="${fmt(x)}" y="${fmt(y)}" width="${fmt(w)}" height="${fmt(
          h
        )}" rx="${r}" ry="${r}" fill="${theme.surfaceFill}" stroke="${
          theme.surfaceBorder
        }" stroke-width="${sw}"${dashAttr}/>` +
        `<path d="${topRoundedRectPath(x, y, w, barH, r)}" fill="${stroke}" stroke="none"/>`
      );
    }

    case 'glass': {
      const glowH = hasRichBody ? Math.min(h * 0.45, Math.max(26, headerBandH)) : h;
      const topGlow = `<path d="${topRoundedRectPath(
        x + 0.5,
        y + 0.5,
        w - 1,
        glowH,
        Math.max(1, r - 0.5)
      )}" fill="${fill}" fill-opacity="${hasRichBody ? '0.52' : '0.78'}" stroke="none"/>`;
      const topAccentLine = `<line x1="${fmt(x + r)}" y1="${fmt(y + 0.7)}" x2="${fmt(
        x + w - r
      )}" y2="${fmt(y + 0.7)}" stroke="${stroke}" stroke-opacity="0.88" stroke-width="1.6" stroke-linecap="round"/>`;
      return (
        `<rect x="${fmt(x)}" y="${fmt(y)}" width="${fmt(w)}" height="${fmt(
          h
        )}" rx="${r}" ry="${r}" fill="${theme.surfaceFill}" stroke="${
          theme.surfaceBorder
        }" stroke-width="${sw}"${dashAttr}/>` +
        topGlow +
        topAccentLine +
        `<rect x="${fmt(x)}" y="${fmt(y)}" width="${fmt(w)}" height="${fmt(
          h
        )}" rx="${r}" ry="${r}" fill="none" stroke="${stroke}" stroke-opacity="0.45" stroke-width="${fmt(
          sw * 0.9
        )}"${dashAttr}/>`
      );
    }

    case 'sketch': {
      const pass1 = buildSketchRectOutline(x, y, w, h, `${seed}:1`, 1.5);
      const pass2 = buildSketchRectOutline(x, y, w, h, `${seed}:2`, 1.1);
      return (
        `<rect x="${fmt(x + 1.5)}" y="${fmt(y + 1.5)}" width="${fmt(w - 3)}" height="${fmt(
          h - 3
        )}" rx="${r}" fill="${fill}" fill-opacity="${theme.isDark ? '0.68' : '0.88'}" stroke="none"/>` +
        `<path d="${pass1}" fill="none" stroke="${stroke}" stroke-width="${fmt(
          sw
        )}" stroke-linecap="round" stroke-linejoin="round"${dashAttr}/>` +
        `<path d="${pass2}" fill="none" stroke="${stroke}" stroke-opacity="0.45" stroke-width="${fmt(
          sw * 0.75
        )}" stroke-linecap="round" stroke-linejoin="round"${dashAttr}/>`
      );
    }

    case 'soft-tint':
    default: {
      const nodeChrome = theme.nodeChrome ?? 'stroked';
      const isBorderless =
        nodeChrome === 'borderless' &&
        !isSelected &&
        !dashAttr &&
        role !== 'neutral' &&
        fill.toUpperCase() !== theme.background.toUpperCase();
      const baseStroke = isBorderless ? 'none' : stroke;
      const baseSw = isBorderless ? 0 : sw;
      const hatch =
        nodeChrome === 'hatched' && role ? hatchKindForRole(role) : null;
      const hatchLayer = hatch
        ? `<rect x="${fmt(x)}" y="${fmt(y)}" width="${fmt(w)}" height="${fmt(
            h
          )}" rx="${r}" ry="${r}" fill="url(#${hatchPatternId(theme, hatch, idPrefix)})" stroke="none"/>`
        : '';
      return (
        `<rect x="${fmt(x)}" y="${fmt(y)}" width="${fmt(w)}" height="${fmt(
          h
        )}" rx="${r}" ry="${r}" fill="${fill}" stroke="none"/>` +
        hatchLayer +
        (baseSw > 0
          ? `<rect x="${fmt(x)}" y="${fmt(y)}" width="${fmt(w)}" height="${fmt(
              h
            )}" rx="${r}" ry="${r}" fill="none" stroke="${baseStroke}" stroke-width="${baseSw}"${dashAttr}/>`
          : '')
      );
    }
  }
}

function renderNodeShape(
  node: PositionedNode,
  theme: ThemeDefinition,
  pal: RolePalette,
  cardStyle: CardStyle,
  isSelected: boolean,
  hasRichBody: boolean,
  headerBandH: number,
  idPrefix?: string
): { markup: string; contentCenterY: number } {
  const { spec, x, y, width, height } = node;
  const fill = spec.color ? escapeXml(spec.color) : pal.fill;
  const stroke = isSelected ? '#2563EB' : spec.stroke ? escapeXml(spec.stroke) : pal.stroke;
  const sw = isSelected ? Math.max(2.3, theme.nodeStrokeWidth + 0.8) : theme.nodeStrokeWidth;
  const dashAttr = spec.dashed ? ' stroke-dasharray="5,3"' : '';
  const r = spec.shape === 'box' ? (theme.borderRadius === 0 ? 0 : 2) : theme.borderRadius;

  const shadowMarkup =
    theme.shadowColor && spec.shape !== 'note' && cardStyle !== 'sketch'
      ? `<rect x="${fmt(x + 1.5)}" y="${fmt(y + 3)}" width="${fmt(width)}" height="${fmt(
          height
        )}" rx="${spec.shape === 'pill' ? fmt(height / 2) : r}" ${paintAttr('fill', theme.shadowColor)}/>`
      : '';

  switch (spec.shape) {
    case 'pill': {
      const pr = height / 2;
      const pillFill =
        cardStyle === 'left-accent' || cardStyle === 'editorial' ? theme.surfaceFill : fill;
      const pillStroke = stroke;
      return {
        markup:
          shadowMarkup +
          `<rect x="${fmt(x)}" y="${fmt(y)}" width="${fmt(width)}" height="${fmt(
            height
          )}" rx="${fmt(pr)}" ry="${fmt(pr)}" fill="${pillFill}" stroke="${pillStroke}" stroke-width="${sw}"${dashAttr}/>`,
        contentCenterY: y + height / 2,
      };
    }

    case 'circle': {
      const cx = x + width / 2;
      const cy = y + height / 2;
      const rad = Math.min(width, height) / 2;
      const circShadow = theme.shadowColor
        ? `<circle cx="${fmt(cx + 1)}" cy="${fmt(cy + 2)}" r="${fmt(rad)}" ${paintAttr('fill', theme.shadowColor)}/>`
        : '';
      return {
        markup:
          circShadow +
          `<circle cx="${fmt(cx)}" cy="${fmt(cy)}" r="${fmt(rad)}" fill="${fill}" stroke="${stroke}" stroke-width="${sw}"${dashAttr}/>`,
        contentCenterY: cy,
      };
    }

    case 'diamond': {
      const cx = x + width / 2;
      const cy = y + height / 2;
      const d = `M ${fmt(cx)} ${fmt(y)} L ${fmt(x + width)} ${fmt(cy)} L ${fmt(cx)} ${fmt(
        y + height
      )} L ${fmt(x)} ${fmt(cy)} Z`;
      const diaFill =
        cardStyle === 'left-accent' || cardStyle === 'editorial' ? theme.surfaceFill : fill;
      return {
        markup: `<path d="${d}" fill="${diaFill}" stroke="${stroke}" stroke-width="${sw}" stroke-linejoin="round"${dashAttr}/>`,
        contentCenterY: cy,
      };
    }

    case 'stack': {
      const dx = 5;
      const dy = 5;
      const fw = width - dx * 2;
      const fh = height - dy * 2;
      const backFill =
        cardStyle === 'left-accent' || cardStyle === 'editorial' || cardStyle === 'glass'
          ? theme.surfaceFill
          : fill;
      const isBorderlessStack = theme.nodeChrome === 'borderless' && !isSelected && spec.role !== 'neutral';
      const backStroke = isBorderlessStack
        ? theme.background
        : cardStyle === 'left-accent' || cardStyle === 'editorial'
          ? theme.surfaceBorder
          : stroke;
      const frontCard = renderCardRectChrome(x, y + dy * 2, fw, fh, r, cardStyle, theme, pal, {
        fill,
        stroke: isBorderlessStack ? theme.background : stroke,
        sw: isBorderlessStack ? 1.4 : sw,
        dashAttr,
        hasRichBody,
        headerBandH,
        seed: `n:${spec.id}`,
        isNote: false,
        role: isBorderlessStack ? 'neutral' : spec.role,
        idPrefix,
        isSelected,
      });
      const m =
        `<rect x="${fmt(x + dx * 2)}" y="${fmt(y)}" width="${fmt(fw)}" height="${fmt(
          fh
        )}" rx="${r}" ry="${r}" fill="${backFill}" fill-opacity="0.65" stroke="${backStroke}" stroke-width="${fmt(
          sw * 0.85
        )}"/>` +
        `<rect x="${fmt(x + dx)}" y="${fmt(y + dy)}" width="${fmt(fw)}" height="${fmt(
          fh
        )}" rx="${r}" ry="${r}" fill="${backFill}" fill-opacity="0.85" stroke="${backStroke}" stroke-width="${fmt(
          sw * 0.92
        )}"/>` +
        frontCard;
      return {
        markup: m,
        contentCenterY: y + dy * 2 + fh / 2,
      };
    }

    case 'tensor': {
      const depthX = 11;
      const depthY = 9;
      const fw = width - depthX;
      const fh = height - depthY;
      const fx = x;
      const fy = y + depthY;

      const topFace = `M ${fmt(fx)} ${fmt(fy)} L ${fmt(fx + depthX)} ${fmt(y)} L ${fmt(
        x + width
      )} ${fmt(y)} L ${fmt(fx + fw)} ${fmt(fy)} Z`;
      const rightFace = `M ${fmt(fx + fw)} ${fmt(fy)} L ${fmt(x + width)} ${fmt(y)} L ${fmt(
        x + width
      )} ${fmt(y + fh)} L ${fmt(fx + fw)} ${fmt(y + height)} Z`;

      const m =
        `<path d="${topFace}" fill="${fill}" stroke="${stroke}" stroke-width="${fmt(
          sw * 0.9
        )}" stroke-linejoin="round"/>` +
        `<path d="${topFace}" fill="${theme.isDark ? '#FFFFFF' : '#000000'}" fill-opacity="${
          theme.isDark ? '0.07' : '0.04'
        }" stroke="none"/>` +
        `<path d="${rightFace}" fill="${fill}" stroke="${stroke}" stroke-width="${fmt(
          sw * 0.9
        )}" stroke-linejoin="round"/>` +
        `<path d="${rightFace}" fill="#000000" fill-opacity="${
          theme.isDark ? '0.24' : '0.10'
        }" stroke="none"/>` +
        `<rect x="${fmt(fx)}" y="${fmt(fy)}" width="${fmt(fw)}" height="${fmt(
          fh
        )}" rx="2" ry="2" fill="${fill}" stroke="${stroke}" stroke-width="${sw}"${dashAttr}/>`;

      return {
        markup: m,
        contentCenterY: fy + fh / 2,
      };
    }

    case 'cylinder': {
      const rx = width / 2;
      const ry = Math.min(9, height * 0.14);
      const topCy = y + ry;
      const botCy = y + height - ry;
      const cylFill =
        cardStyle === 'left-accent' || cardStyle === 'editorial' ? theme.surfaceFill : fill;
      const bodyPath =
        `M ${fmt(x)} ${fmt(topCy)} ` +
        `L ${fmt(x)} ${fmt(botCy)} ` +
        `A ${fmt(rx)} ${fmt(ry)} 0 0 0 ${fmt(x + width)} ${fmt(botCy)} ` +
        `L ${fmt(x + width)} ${fmt(topCy)} Z`;
      const topEllipse = `<ellipse cx="${fmt(x + rx)}" cy="${fmt(topCy)}" rx="${fmt(rx)}" ry="${fmt(
        ry
      )}" fill="${fill}" stroke="${stroke}" stroke-width="${sw}"/>`;
      const topTint = `<ellipse cx="${fmt(x + rx)}" cy="${fmt(topCy)}" rx="${fmt(rx)}" ry="${fmt(
        ry
      )}" fill="${theme.isDark ? '#FFFFFF' : '#000000'}" fill-opacity="0.06" stroke="none"/>`;

      return {
        markup:
          `<path d="${bodyPath}" fill="${cylFill}" stroke="${stroke}" stroke-width="${sw}" stroke-linejoin="round"${dashAttr}/>` +
          topEllipse +
          topTint,
        contentCenterY: topCy + ry + (botCy - (topCy + ry)) / 2,
      };
    }

    case 'note': {
      return {
        markup: renderCardRectChrome(x, y, width, height, 5, cardStyle, theme, pal, {
          fill,
          stroke,
          sw,
          dashAttr,
          hasRichBody,
          headerBandH,
          seed: `n:${spec.id}`,
          isNote: true,
        }),
        contentCenterY: y + height / 2,
      };
    }

    case 'box':
    case 'rounded':
    default: {
      return {
        markup:
          shadowMarkup +
          renderCardRectChrome(x, y, width, height, r, cardStyle, theme, pal, {
            fill,
            stroke,
            sw,
            dashAttr,
            hasRichBody,
            headerBandH,
            seed: `n:${spec.id}`,
            isNote: false,
            role: spec.role,
            idPrefix,
            isSelected,
          }),
        contentCenterY: y + height / 2,
      };
    }
  }
}

function renderNode(
  node: PositionedNode,
  theme: ThemeDefinition,
  cardStyle: CardStyle,
  opts: RenderOptions
): string {
  const { spec, x, y, width, height } = node;
  const pal = getRolePalette(theme, spec.role);
  const isSelected = Boolean(
    opts.interactive && opts.selectedType === 'node' && opts.selectedId === spec.id
  );

  // For clean neutral-surface cards (left-accent / editorial), body uses high-contrast neutral text
  const useNeutralBodyInk = cardStyle === 'left-accent' || cardStyle === 'editorial';
  const customInk = spec.textColor ? escapeXml(spec.textColor) : undefined;
  const titleColor = customInk ?? (useNeutralBodyInk ? theme.titleColor : pal.text);
  const bodyInkColor = customInk ?? (cardStyle === 'header-band' || useNeutralBodyInk ? theme.titleColor : pal.text);
  const subtextColor = useNeutralBodyInk ? theme.subtitleColor : pal.subtext;

  const content = measureNodeContent(spec);
  const { labelLines, subLines, detailLines, tags, labelFontSize } = content;
  const hasRichBody = detailLines.length > 0 || tags.length > 0;
  const totalContentHeight = content.height;

  const frontY = spec.shape === 'stack' ? y + 10 : spec.shape === 'tensor' ? y + 9 : y;
  const frontH = spec.shape === 'stack' ? height - 10 : spec.shape === 'tensor' ? height - 9 : height;
  const headerBandH = Math.max(28, (frontH - totalContentHeight) / 2 + content.headerHeight + 5);

  const { markup: shapeMarkup, contentCenterY } = renderNodeShape(
    node,
    theme,
    pal,
    cardStyle,
    isSelected,
    hasRichBody,
    headerBandH,
    opts.idPrefix
  );

  let frontX = x;
  let frontW = width;
  if (spec.shape === 'tensor') frontW = width - 11;
  if (spec.shape === 'stack') frontW = width - 10;
  const contentCenterX = frontX + frontW / 2 + (cardStyle === 'left-accent' ? 2 : 0);

  // Top edge of the next line; every line advances by its own measured height
  let cursorY = contentCenterY - totalContentHeight / 2;

  const textParts: string[] = [];
  const labelStyle = {
    fontSize: labelFontSize,
    fontFamily: theme.fontFamily,
    fontWeight: spec.shape === 'note' ? 500 : 600,
    fill: titleColor,
  };

  labelLines.forEach((line, i) => {
    const cy = cursorY + line.height / 2;
    if (i === 0 && content.hasIcon && spec.icon) {
      const iconSize = 14;
      const lineW = measureRichLine(line.text, labelFontSize, true, fontKindOf(theme.fontFamily)).width;
      const startX = contentCenterX - (iconSize + 6 + lineW) / 2;
      textParts.push(renderIconSvg(spec.icon, startX, cy - iconSize / 2, iconSize, pal.stroke));
      textParts.push(
        renderRichLineSvg(line.text, startX + iconSize + 6, cy, { ...labelStyle, align: 'left' })
      );
    } else {
      textParts.push(renderRichLineSvg(line.text, contentCenterX, cy, labelStyle));
    }
    cursorY += line.height;
  });

  if (subLines.length > 0) {
    cursorY += 3;
    for (const line of subLines) {
      textParts.push(
        renderRichLineSvg(line.text, contentCenterX, cursorY + line.height / 2, {
          fontSize: SUB_FONT_SIZE,
          fontFamily: line.mono ? theme.monoFontFamily : theme.fontFamily,
          fontWeight: 500,
          fill: subtextColor,
        })
      );
      cursorY += line.height;
    }
  }

  // Divider (header-band already draws its full-width divider line!)
  if (hasRichBody) {
    const dividerY = cursorY + 5;
    const drawsOwnBand =
      cardStyle === 'header-band' && ['rounded', 'box', 'stack'].includes(spec.shape);
    if (!drawsOwnBand) {
      textParts.push(
        `<line x1="${fmt(frontX + (cardStyle === 'left-accent' ? 14 : 12))}" y1="${fmt(
          dividerY
        )}" x2="${fmt(frontX + frontW - 12)}" y2="${fmt(dividerY)}" stroke="${
          pal.stroke
        }" stroke-opacity="0.24" stroke-width="1"/>`
      );
    }
    cursorY = dividerY + 5;
  }

  if (detailLines.length > 0) {
    const leftX = frontX + (cardStyle === 'left-accent' ? 16 : 14);
    for (const line of detailLines) {
      const cy = cursorY + line.height / 2;
      textParts.push(
        `<circle cx="${fmt(leftX + 2.5)}" cy="${fmt(cy)}" r="2" fill="${
          pal.stroke
        }" fill-opacity="0.78"/>`
      );
      textParts.push(
        renderRichLineSvg(line.text, leftX + 9, cy, {
          fontSize: DETAIL_FONT_SIZE,
          fontFamily: theme.fontFamily,
          fontWeight: 400,
          fill: bodyInkColor,
          align: 'left',
        })
      );
      cursorY += line.height;
    }
  }

  if (tags.length > 0) {
    const tagY = cursorY + (detailLines.length > 0 ? 6 : 4);
    const chipH = 17;
    const totalRowW =
      tags.reduce((sum, t) => sum + t.width, 0) + Math.max(0, tags.length - 1) * TAG_GAP;
    let cx = contentCenterX - totalRowW / 2;
    for (const tag of tags) {
      textParts.push(
        `<rect x="${fmt(cx)}" y="${fmt(tagY)}" width="${fmt(tag.width)}" height="${chipH}" rx="4" ry="4" fill="${
          theme.isDark ? '#FFFFFF' : pal.fill
        }" fill-opacity="${theme.isDark ? '0.09' : '0.85'}" stroke="${
          pal.stroke
        }" stroke-opacity="0.34" stroke-width="0.8"/>`
      );
      textParts.push(
        `<text x="${fmt(cx + tag.width / 2)}" y="${fmt(
          baselineFor(tagY + chipH / 2, TAG_FONT_SIZE)
        )}" text-anchor="middle" font-family="${escapeXml(
          theme.monoFontFamily
        )}" font-size="${TAG_FONT_SIZE}" font-weight="600" fill="${pal.subtext}">${escapeXml(tag.text)}</text>`
      );
      cx += tag.width + TAG_GAP;
    }
  }

  let badgeMarkup = '';
  if (spec.badge) {
    const bw = Math.max(24, spec.badge.length * 6.2 + 12);
    const bh = 15;
    const bx = x + width - bw + 4;
    const by = frontY - 7;
    if (theme.id === 'neurips' || theme.id === 'nature' || theme.id === 'ieee' || theme.id === 'minimal-mono') {
      // Quiet paper-grade hairline tag (no loud floating dark SaaS pill)
      const tagRx = theme.borderRadius === 0 ? '0' : '2.5';
      badgeMarkup =
        `<rect x="${fmt(bx)}" y="${fmt(by)}" width="${fmt(bw)}" height="${bh}" rx="${tagRx}" ry="${tagRx}" fill="${theme.background}" stroke="${pal.stroke}" stroke-width="0.8"/>` +
        `<text x="${fmt(bx + bw / 2)}" y="${fmt(baselineFor(by + bh / 2, 9))}" text-anchor="middle" font-family="${escapeXml(
          theme.monoFontFamily
        )}" font-size="9" font-weight="600" fill="${pal.text}">${escapeXml(spec.badge)}</text>`;
    } else {
      const badgeRx = theme.category === 'paper' ? '3' : '7.5';
      badgeMarkup =
        `<rect x="${fmt(bx)}" y="${fmt(by)}" width="${fmt(bw)}" height="${bh}" rx="${badgeRx}" ry="${badgeRx}" fill="${pal.badgeBg}" stroke="${theme.background}" stroke-width="1.1"/>` +
        `<text x="${fmt(bx + bw / 2)}" y="${fmt(baselineFor(by + bh / 2, 9.2))}" text-anchor="middle" font-family="${escapeXml(
          theme.monoFontFamily
        )}" font-size="9.2" font-weight="600" fill="${pal.badgeText}">${escapeXml(spec.badge)}</text>`;
    }
  }

  const selectionHalo = isSelected
    ? `<rect x="${fmt(x - 4)}" y="${fmt(y - 4)}" width="${fmt(width + 8)}" height="${fmt(
        height + 8
      )}" rx="${theme.borderRadius + 3}" fill="none" stroke="#3B82F6" stroke-width="1.5" stroke-dasharray="4,3"/>`
    : '';

  const dataAttrs = opts.cleanForExport
    ? ''
    : ` data-pf-type="node" data-pf-id="${escapeXml(spec.id)}" style="cursor:grab"`;

  return `<g${dataAttrs}>${selectionHalo}${shapeMarkup}${textParts.join('')}${badgeMarkup}</g>`;
}

function buildRoundedOrthogonalPath(
  points: Array<{ x: number; y: number }>,
  radius = 8
): string {
  if (points.length < 2) return '';
  if (points.length === 2) {
    return `M ${fmt(points[0].x)} ${fmt(points[0].y)} L ${fmt(points[1].x)} ${fmt(points[1].y)}`;
  }

  let d = `M ${fmt(points[0].x)} ${fmt(points[0].y)}`;

  for (let i = 1; i < points.length - 1; i++) {
    const prev = points[i - 1];
    const curr = points[i];
    const next = points[i + 1];

    const v1x = prev.x - curr.x;
    const v1y = prev.y - curr.y;
    const v2x = next.x - curr.x;
    const v2y = next.y - curr.y;

    const len1 = Math.hypot(v1x, v1y);
    const len2 = Math.hypot(v2x, v2y);
    const r = Math.min(radius, len1 / 2, len2 / 2);

    if (r < 1) {
      d += ` L ${fmt(curr.x)} ${fmt(curr.y)}`;
      continue;
    }

    const pStart = { x: curr.x + (v1x / len1) * r, y: curr.y + (v1y / len1) * r };
    const pEnd = { x: curr.x + (v2x / len2) * r, y: curr.y + (v2y / len2) * r };

    d += ` L ${fmt(pStart.x)} ${fmt(pStart.y)} Q ${fmt(curr.x)} ${fmt(curr.y)} ${fmt(
      pEnd.x
    )} ${fmt(pEnd.y)}`;
  }

  const last = points[points.length - 1];
  d += ` L ${fmt(last.x)} ${fmt(last.y)}`;
  return d;
}

function buildSketchPolylinePath(points: Array<{ x: number; y: number }>, seed: string): string {
  if (points.length < 2) return '';
  const rand = makeSeededRand(seed);
  let d = `M ${fmt(points[0].x)} ${fmt(points[0].y)}`;
  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i];
    const b = points[i + 1];
    d += ' ' + sketchLinePath(a.x, a.y, b.x, b.y, rand, 1.5);
  }
  return d;
}

function computeEdgeLabelPoint(edge: PositionedEdge): { x: number; y: number } {
  const pts = edge.points;
  if (edge.spec.curve === 'curved' && pts.length === 4) {
    const [p0, p1, p2, p3] = pts;
    return {
      x: 0.125 * p0.x + 0.375 * p1.x + 0.375 * p2.x + 0.125 * p3.x,
      y: 0.125 * p0.y + 0.375 * p1.y + 0.375 * p2.y + 0.125 * p3.y,
    };
  }
  if (pts.length === 2) {
    return { x: (pts[0].x + pts[1].x) / 2, y: (pts[0].y + pts[1].y) / 2 };
  }
  let bestLen = -1;
  let bestMid = pts[0];
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    if (len > bestLen) {
      bestLen = len;
      bestMid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    }
  }
  return bestMid;
}

function renderInlineArrowhead(
  tip: { x: number; y: number },
  from: { x: number; y: number },
  color: string,
  sw: number,
  arrowStyle: ThemeDefinition['arrowStyle'] = 'stealth'
): string {
  const dx = tip.x - from.x;
  const dy = tip.y - from.y;
  const len = Math.hypot(dx, dy);
  if (len < 1e-4) return '';
  const ux = dx / len;
  const uy = dy / len;
  const px = -uy;
  const py = ux;
  const scale = 0.6 * Math.max(1.15, sw);
  if (arrowStyle === 'chevron') {
    const back = 6.2 * scale;
    const halfW = 3.2 * scale;
    const p1x = tip.x - ux * back + px * halfW;
    const p1y = tip.y - uy * back + py * halfW;
    const p2x = tip.x - ux * back - px * halfW;
    const p2y = tip.y - uy * back - py * halfW;
    return `<path d="M ${fmt(p1x)} ${fmt(p1y)} L ${fmt(tip.x)} ${fmt(tip.y)} L ${fmt(p2x)} ${fmt(p2y)}" fill="none" stroke="${color}" stroke-width="${fmt(
      Math.max(1.1, sw)
    )}" stroke-linecap="round" stroke-linejoin="round"/>`;
  }
  const back = (arrowStyle === 'latex' ? 8.8 : 8.4) * scale;
  const halfW = (arrowStyle === 'latex' ? 2.9 : 3.2) * scale;
  const baseX = tip.x - ux * back;
  const baseY = tip.y - uy * back;
  const p1x = baseX + px * halfW;
  const p1y = baseY + py * halfW;
  const p2x = baseX - px * halfW;
  const p2y = baseY - py * halfW;
  if (arrowStyle === 'latex') {
    return `<polygon points="${fmt(tip.x)},${fmt(tip.y)} ${fmt(p1x)},${fmt(p1y)} ${fmt(p2x)},${fmt(p2y)}" fill="${color}"/>`;
  }
  const notch = 6.2 * scale;
  const notchX = tip.x - ux * notch;
  const notchY = tip.y - uy * notch;
  return `<polygon points="${fmt(tip.x)},${fmt(tip.y)} ${fmt(p1x)},${fmt(p1y)} ${fmt(notchX)},${fmt(notchY)} ${fmt(p2x)},${fmt(p2y)}" fill="${color}"/>`;
}

function renderEdge(
  edge: PositionedEdge,
  theme: ThemeDefinition,
  cardStyle: CardStyle,
  opts: RenderOptions
): string {
  const { spec, points } = edge;
  if (points.length < 2) return '';

  const isSelected = Boolean(
    opts.interactive && opts.selectedType === 'edge' && opts.selectedId === edge.id
  );
  const strokeColor = isSelected
    ? '#2563EB'
    : spec.role
      ? getRolePalette(theme, spec.role).stroke
      : theme.edgeColor;
  const markerKey = spec.role ?? 'default';

  const effectiveStyle = spec.dashed ? 'dashed' : spec.style;
  const dashAttr =
    effectiveStyle === 'dashed'
      ? ' stroke-dasharray="5.5,3.5"'
      : effectiveStyle === 'dotted'
        ? ' stroke-dasharray="2,3"'
        : '';

  const sw = isSelected ? theme.edgeWidth + 1.1 : theme.edgeWidth;

  let pathD: string;
  if (spec.curve === 'curved' && points.length === 4) {
    const [p0, p1, p2, p3] = points;
    pathD = `M ${fmt(p0.x)} ${fmt(p0.y)} C ${fmt(p1.x)} ${fmt(p1.y)}, ${fmt(p2.x)} ${fmt(
      p2.y
    )}, ${fmt(p3.x)} ${fmt(p3.y)}`;
  } else if (spec.curve === 'straight' && points.length === 2) {
    const p0 = points[0];
    const pLast = points[points.length - 1];
    pathD =
      cardStyle === 'sketch'
        ? buildSketchPolylinePath([p0, pLast], `e:${edge.id}`)
        : `M ${fmt(p0.x)} ${fmt(p0.y)} L ${fmt(pLast.x)} ${fmt(pLast.y)}`;
  } else {
    pathD =
      cardStyle === 'sketch'
        ? buildSketchPolylinePath(points, `e:${edge.id}`)
        : buildRoundedOrthogonalPath(points, theme.edgeBendRadius ?? (theme.category === 'paper' ? 4 : 6));
  }

  const useInlineArrows = Boolean(opts.inlineArrowheads);
  const markerEnd =
    !useInlineArrows && (spec.arrow === 'end' || spec.arrow === 'both')
      ? ` marker-end="url(#${markerId(theme, markerKey, 'end', opts.idPrefix)})"`
      : '';
  const markerStart =
    !useInlineArrows && spec.arrow === 'both'
      ? ` marker-start="url(#${markerId(theme, markerKey, 'start', opts.idPrefix)})"`
      : '';

  const parts: string[] = [];
  const dataAttrs = opts.cleanForExport
    ? ''
    : ` data-pf-type="edge" data-pf-id="${escapeXml(edge.id)}" data-pf-edge-index="${edge.index}" style="cursor:pointer"`;

  parts.push(`<g${dataAttrs}>`);

  if (opts.interactive && !opts.cleanForExport) {
    parts.push(`<path d="${pathD}" fill="none" stroke="transparent" stroke-width="14"/>`);
  }

  parts.push(
    `<path d="${pathD}" fill="none" stroke="${strokeColor}" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round"${dashAttr}${markerStart}${markerEnd}/>`
  );

  if (useInlineArrows && spec.arrow !== 'none') {
    const endTip = points[points.length - 1];
    let endPrev = points[points.length - 2];
    for (let i = points.length - 2; i >= 0; i--) {
      if (Math.hypot(endTip.x - points[i].x, endTip.y - points[i].y) > 0.5) {
        endPrev = points[i];
        break;
      }
    }
    parts.push(renderInlineArrowhead(endTip, endPrev, strokeColor, sw, theme.arrowStyle));

    if (spec.arrow === 'both') {
      const startTip = points[0];
      let startNext = points[1];
      for (let i = 1; i < points.length; i++) {
        if (Math.hypot(startTip.x - points[i].x, startTip.y - points[i].y) > 0.5) {
          startNext = points[i];
          break;
        }
      }
      parts.push(renderInlineArrowhead(startTip, startNext, strokeColor, sw, theme.arrowStyle));
    }
  }

  if (spec.step !== undefined) {
    const stepStr = String(spec.step);
    const mid = computeEdgeLabelPoint(edge);
    const sx = edge.labelBox ? edge.labelBox.x - 10 : mid.x;
    const sy = edge.labelBox ? edge.labelBox.y + edge.labelBox.height / 2 : mid.y;
    const r = Math.max(7, stepStr.length * 3.4 + 4);
    const outlined = theme.id === 'ieee' || theme.id === 'nature';
    parts.push(
      `<circle cx="${fmt(sx)}" cy="${fmt(sy)}" r="${fmt(r)}" fill="${
        outlined ? theme.background : theme.edgeColor
      }" stroke="${theme.edgeColor}" stroke-width="1.05"/>` +
        `<text x="${fmt(sx)}" y="${fmt(baselineFor(sy, 9.5))}" text-anchor="middle" font-family="${escapeXml(
          theme.fontFamily
        )}" font-size="9.5" font-weight="700" fill="${outlined ? theme.titleColor : theme.background}">${escapeXml(
          stepStr
        )}</text>`
    );
  }

  parts.push(`</g>`);
  return parts.join('');
}

/** Labels are painted after every edge path so a later edge never strikes through them. */
function renderEdgeLabel(
  edge: PositionedEdge,
  theme: ThemeDefinition,
  opts: RenderOptions
): string {
  const { spec, points } = edge;
  if (!spec.label || points.length < 2) return '';
  const isSelected = Boolean(
    opts.interactive && opts.selectedType === 'edge' && opts.selectedId === edge.id
  );
  const parts: string[] = [
    opts.cleanForExport
      ? '<g>'
      : `<g data-pf-type="edge" data-pf-id="${escapeXml(edge.id)}" data-pf-edge-index="${edge.index}" style="cursor:pointer">`,
  ];

  {
    const fontSize = 10.5;
    let bx: number;
    let by: number;
    let bw: number;
    let bh: number;

    if (edge.labelBox) {
      bx = edge.labelBox.x;
      by = edge.labelBox.y;
      bw = edge.labelBox.width;
      bh = edge.labelBox.height;
    } else {
      const mid = computeEdgeLabelPoint(edge);
      const measured = measureRichLine(spec.label, fontSize, false);
      bw = measured.width + 14;
      bh = Math.max(19, measured.height + 7);
      bx = mid.x - bw / 2;
      by = mid.y - bh / 2;
    }

    const borderlessLabel = theme.category === 'paper' || theme.cardStyle === 'soft-tint';
    parts.push(
      borderlessLabel && !isSelected
        ? `<rect x="${fmt(bx + 1)}" y="${fmt(by + 1)}" width="${fmt(Math.max(4, bw - 2))}" height="${fmt(
            Math.max(4, bh - 2)
          )}" rx="3" ry="3" fill="${theme.edgeLabelBg}" fill-opacity="0.92" stroke="none"/>`
        : `<rect x="${fmt(bx)}" y="${fmt(by)}" width="${fmt(bw)}" height="${fmt(
            bh
          )}" rx="4" ry="4" fill="${theme.edgeLabelBg}" stroke="${
            isSelected ? '#2563EB' : theme.edgeLabelBorder
          }" stroke-width="0.9"/>`
    );

    parts.push(
      renderRichLineSvg(spec.label, bx + bw / 2, by + bh / 2, {
        fontSize,
        fontFamily: isTensorShape(spec.label) ? theme.monoFontFamily : theme.fontFamily,
        fontWeight: 500,
        fill: spec.role ? getRolePalette(theme, spec.role).subtext : theme.edgeLabelText,
      })
    );
  }

  parts.push(`</g>`);
  return parts.join('');
}

function renderHeader(layout: DiagramLayout, theme: ThemeDefinition): string {
  const { spec, width } = layout;
  if (!spec.title && !spec.subtitle) return '';

  const parts: string[] = [];
  let y = (spec.padding ?? 32) + 8;

  if (spec.title) {
    parts.push(
      renderRichLineSvg(spec.title, width / 2, y, {
        fontSize: 16.5,
        fontFamily: theme.fontFamily,
        fontWeight: 700,
        fill: theme.titleColor,
      })
    );
    y += 22;
  }

  if (spec.subtitle) {
    parts.push(
      renderRichLineSvg(spec.subtitle, width / 2, y, {
        fontSize: 11.5,
        fontFamily: theme.fontFamily,
        fontWeight: 400,
        fill: theme.subtitleColor,
      })
    );
  }

  return `<g>${parts.join('')}</g>`;
}

function renderDiagramBodyLayers(
  layout: DiagramLayout,
  theme: ThemeDefinition,
  cardStyle: CardStyle,
  opts: RenderOptions
): { defsInner: string; body: string } {
  const rawDefs = buildMarkerDefs(
    theme,
    opts.inlineArrowheads ? [] : layout.edges,
    opts.idPrefix,
    false,
    layout.nodes.length > 0
  );
  const defsInner = rawDefs.replace(/^<defs>|<\/defs>$/g, '');
  const plot = layout.plot ? renderPlotBodySvg(layout.plot, theme, opts.idPrefix) : '';
  const groups = layout.groups.map((g) => renderGroup(g, theme, cardStyle, opts)).join('');
  const edges = layout.edges.map((e) => renderEdge(e, theme, cardStyle, opts)).join('');
  const groupHeaders = layout.groups
    .map((g) => renderGroupHeader(g, layout.edges, theme, opts))
    .join('');
  const edgeLabels = layout.edges.map((e) => renderEdgeLabel(e, theme, opts)).join('');
  const nodes = layout.nodes.map((n) => renderNode(n, theme, cardStyle, opts)).join('');
  return {
    defsInner,
    body: plot + groups + edges + groupHeaders + edgeLabels + nodes,
  };
}

/**
 * Renders a DiagramLayout into 100% pure native SVG across 12 themes and 6 card styles.
 * Zero <foreignObject>, zero <script>, zero external CSS dependencies.
 */
export function renderDiagramToSvg(layout: DiagramLayout, opts: RenderOptions = {}): string {
  // Completely isolated dispatch for the 3 independent design systems (zero legacy theme bleed!)
  if (layout.system) {
    const engine = getDesignSystem(layout.system);
    if (!layout.panels) {
      return engine.renderSvg(layout, {
        idPrefix: opts.idPrefix,
        transparent: opts.transparent,
        inlineArrowheads: opts.inlineArrowheads,
        cleanForExport: opts.cleanForExport,
      });
    }

    const defaults = engine.panelDefaults;
    const { width, height } = layout;
    const bgRect = opts.transparent
      ? ''
      : `<rect x="0" y="0" width="${width}" height="${height}" fill="${defaults.background}"/>`;
    const defsParts: string[] = [];
    const panelBodies: string[] = [];

    for (const panel of layout.panels.panels) {
      const subPrefix = `${opts.idPrefix ? `${opts.idPrefix}-` : ''}p${panel.index}`;
      const subEngine = getDesignSystem(panel.layout.system ?? layout.system);
      const rendered = subEngine.renderBody(panel.layout, {
        idPrefix: subPrefix,
        transparent: true,
        inlineArrowheads: opts.inlineArrowheads,
        cleanForExport: opts.cleanForExport,
      });
      if (rendered.defs) defsParts.push(rendered.defs);
      const chrome = renderSystemPanelChromeSvg(
        panel,
        layout.panels.frame,
        layout.panels.labelPosition,
        defaults,
        layout.system,
        opts.cleanForExport ?? true
      );
      panelBodies.push(
        chrome +
          `<g transform="translate(${fmt(panel.contentX)}, ${fmt(panel.contentY)})">${rendered.body}</g>`
      );
    }

    const headerParts: string[] = [];
    if (layout.spec.title) {
      headerParts.push(
        renderRichLineSvg(layout.spec.title, width / 2, 24, {
          fontSize: 13.5,
          fontFamily: defaults.fontFamily,
          fontWeight: 600,
          fill: defaults.titleColor,
        })
      );
    }
    const caption =
      layout.spec.caption && layout.panels.captionY !== undefined
        ? renderRichLineSvg(layout.spec.caption, width / 2, layout.panels.captionY, {
            fontSize: 11,
            fontFamily: defaults.fontFamily,
            fontWeight: 400,
            fill: defaults.subtitleColor,
          })
        : '';

    return (
      `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="${escapeXml(
        parseRichSegments(layout.spec.title ?? `PaperFig ${engine.name}`)
          .map((seg) => seg.content)
          .join('')
      )}">` +
      (defsParts.length ? `<defs>${defsParts.join('')}</defs>` : '') +
      bgRect +
      (headerParts.length ? `<g>${headerParts.join('')}</g>` : '') +
      panelBodies.join('') +
      caption +
      `</svg>`
    );
  }

  const theme = getTheme(opts.themeOverride ?? layout.spec.theme);
  const cardStyle: CardStyle = opts.cardStyleOverride ?? layout.spec.cardStyle ?? theme.cardStyle;
  const { width, height } = layout;

  const hasPattern =
    (theme.canvasPattern === 'grid' || theme.canvasPattern === 'dots') &&
    Boolean(theme.patternColor ?? theme.gridColor);

  const bgRect = opts.transparent
    ? ''
    : `<rect x="0" y="0" width="${width}" height="${height}" fill="${theme.background}"/>` +
      (hasPattern
        ? `<rect x="0" y="0" width="${width}" height="${height}" fill="url(#${svgIdPrefix(opts.idPrefix)}pf-${theme.id}-bg-pattern)"/>`
        : '');

  if (layout.panels) {
    const outerDefs = buildMarkerDefs(theme, [], opts.idPrefix, true).replace(
      /^<defs>|<\/defs>$/g,
      ''
    );
    const defsParts: string[] = outerDefs ? [outerDefs] : [];
    const panelBodies: string[] = [];

    for (const panel of layout.panels.panels) {
      const subPrefix = `${opts.idPrefix ? `${opts.idPrefix}-` : ''}p${panel.index}`;
      const subCardStyle = opts.cardStyleOverride ?? panel.spec.cardStyle ?? cardStyle;
      const subOpts: RenderOptions = {
        ...opts,
        idPrefix: subPrefix,
        cardStyleOverride: subCardStyle,
        transparent: true,
      };
      const rendered = renderDiagramBodyLayers(panel.layout, theme, subCardStyle, subOpts);
      if (rendered.defsInner) defsParts.push(rendered.defsInner);

      const chrome = renderPanelChromeSvg(
        panel,
        layout.panels.frame,
        layout.panels.labelPosition,
        theme,
        opts.cleanForExport ?? true
      );
      panelBodies.push(
        chrome +
          `<g transform="translate(${fmt(panel.contentX)}, ${fmt(panel.contentY)})">${rendered.body}</g>`
      );
    }

    const header = renderHeader(layout, theme);
    const caption =
      layout.spec.caption && layout.panels.captionY !== undefined
        ? renderRichLineSvg(layout.spec.caption, width / 2, layout.panels.captionY, {
            fontSize: 11.5,
            fontFamily: theme.fontFamily,
            fontWeight: 400,
            fill: theme.subtitleColor,
          })
        : '';

    return (
      `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="${escapeXml(
        parseRichSegments(layout.spec.title ?? 'PaperFig Composite Figure')
          .map((seg) => seg.content)
          .join('')
      )}">` +
      `<defs>${defsParts.join('')}</defs>` +
      bgRect +
      header +
      panelBodies.join('') +
      caption +
      `</svg>`
    );
  }

  const defs = buildMarkerDefs(
    theme,
    opts.inlineArrowheads ? [] : layout.edges,
    opts.idPrefix,
    true,
    layout.nodes.length > 0
  );
  const header = layout.plot ? renderPlotFrameTextSvg(layout.plot, theme) : renderHeader(layout, theme);
  const { body } = renderDiagramBodyLayers(layout, theme, cardStyle, opts);

  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="${escapeXml(
      parseRichSegments(layout.spec.title ?? 'PaperFig Diagram')
        .map((seg) => seg.content)
        .join('')
    )}">` +
    defs +
    bgRect +
    header +
    body +
    `</svg>`
  );
}
