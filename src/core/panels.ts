import {
  DiagramLayout,
  DiagramSpec,
  PanelFrameStyle,
  PanelLabelPosition,
  PanelLabelStyle,
  PanelSpec,
} from './schema';
import { escapeXml, fmt, measureRichLine, ownLookup, renderRichLineSvg, sanitizeSvgColor } from './math';
import { getTheme, ThemeDefinition } from './themes';
import { getDesignSystem } from '../systems';
import type { DesignSystemId, StyleAuditReport, SystemPanelDefaults } from '../systems/types';

export interface PositionedPanel {
  index: number;
  id: string;
  badge: string;
  spec: PanelSpec;
  row: number;
  col: number;
  colSpan: number;
  x: number;
  y: number;
  width: number;
  height: number;
  headerHeight: number;
  contentX: number;
  contentY: number;
  layout: DiagramLayout;
}

export interface ComputedPanelsLayout {
  columns: number;
  gap: number;
  labelStyle: PanelLabelStyle;
  labelPosition: PanelLabelPosition;
  frame: PanelFrameStyle;
  alignHeights: boolean;
  captionY?: number;
  panels: PositionedPanel[];
}

export function formatPanelBadge(index: number, style: PanelLabelStyle, explicit?: string): string {
  if (explicit !== undefined) return explicit;
  if (style === 'none') return '';
  const letter = String.fromCharCode(97 + (index % 26));
  const suffix = index >= 26 ? String(Math.floor(index / 26)) : '';
  const lower = `${letter}${suffix}`;
  const upper = `${letter.toUpperCase()}${suffix}`;
  switch (style) {
    case 'lower-paren':
      return `(${lower})`;
    case 'upper-paren':
      return `(${upper})`;
    case 'lower-bold':
      return lower;
    case 'upper-bold':
      return upper;
  }
}

function sanitizeColorMap(
  raw: Record<string, string> | undefined
): Record<string, string> | undefined {
  if (!raw) return undefined;
  const out: Record<string, string> = Object.create(null);
  let count = 0;
  for (const [k, v] of Object.entries(raw)) {
    const clean = sanitizeSvgColor(v);
    if (clean) {
      out[k] = clean;
      count++;
    }
  }
  return count > 0 ? out : undefined;
}

export function buildSubPanelSpec(
  root: DiagramSpec,
  panel: PanelSpec,
  panelEntitySlots?: Record<string, number>
): DiagramSpec {
  const mergedEntityColors = sanitizeColorMap(
    root.entityColors || panel.entityColors
      ? { ...(root.entityColors ?? {}), ...(panel.entityColors ?? {}) }
      : undefined
  );

  const threadedNodes =
    mergedEntityColors && panel.nodes?.length
      ? panel.nodes.map((n) => {
          if (n.color) return n;
          const mapped = ownLookup(mergedEntityColors, n.label) ?? ownLookup(mergedEntityColors, n.id);
          return mapped ? { ...n, color: mapped } : n;
        })
      : panel.nodes ?? [];

  let threadedPlot = panel.plot;
  if (threadedPlot) {
    const plotEntityColors = sanitizeColorMap(
      mergedEntityColors || threadedPlot.entityColors
        ? { ...(mergedEntityColors ?? {}), ...(threadedPlot.entityColors ?? {}) }
        : undefined
    );
    const plotEntitySlots =
      panelEntitySlots || threadedPlot.entitySlots
        ? Object.assign(Object.create(null), panelEntitySlots ?? {}, threadedPlot.entitySlots ?? {})
        : undefined;
    if (plotEntityColors || plotEntitySlots) {
      threadedPlot = {
        ...threadedPlot,
        ...(plotEntityColors ? { entityColors: plotEntityColors } : {}),
        ...(plotEntitySlots ? { entitySlots: plotEntitySlots } : {}),
      };
    }
  }

  return {
    system: panel.system ?? root.system,
    theme: root.theme,
    cardStyle: panel.cardStyle ?? root.cardStyle,
    direction: panel.direction ?? root.direction,
    padding: panel.padding ?? 18,
    spacing: panel.spacing ?? root.spacing,
    widthMode: 'auto',
    entityColors: mergedEntityColors,
    wireLegend: panel.wireLegend,
    tracks: panel.tracks,
    groups: panel.groups ?? [],
    nodes: threadedNodes,
    edges: panel.edges ?? [],
    plot: threadedPlot,
  };
}

/**
 * Multi-panel global Color Threading (`figure-style` §4.1):
 * Entities appearing across >=2 plot panels receive canonical shared slots (0..S-1).
 * Within any panel that contains at least one shared entity, unshared local entities are
 * assigned distinct non-colliding slots starting after the reserved shared slots so local
 * entities never collide on slot 0 with a shared entity.
 */
function computePanelEntitySlots(panels: PanelSpec[]): Array<Record<string, number> | undefined> {
  const panelCounts = new Map<string, number>();
  const firstOrder: string[] = [];
  const namesByPanel: string[][] = panels.map((p) => {
    if (!p.plot) return [];
    const seen = new Set<string>();
    const list: string[] = [];
    const add = (name: string) => {
      if (seen.has(name)) return;
      seen.add(name);
      list.push(name);
    };
    if (p.plot.kind === 'bar') {
      for (const b of p.plot.bars) add(b.label);
    } else if (
      p.plot.kind === 'grouped-bar' ||
      p.plot.kind === 'line' ||
      p.plot.kind === 'scatter'
    ) {
      for (const s of p.plot.series) add(s.name);
    }
    for (const name of list) {
      if (!panelCounts.has(name)) firstOrder.push(name);
      panelCounts.set(name, (panelCounts.get(name) ?? 0) + 1);
    }
    return list;
  });

  const shared = firstOrder.filter((n) => (panelCounts.get(n) ?? 0) >= 2);
  if (shared.length === 0) return panels.map(() => undefined);

  const sharedSlotMap = new Map<string, number>();
  shared.forEach((name, idx) => sharedSlotMap.set(name, idx));

  return panels.map((p, idx) => {
    const names = namesByPanel[idx];
    if (names.length === 0) return undefined;
    const hasShared = names.some((n) => sharedSlotMap.has(n));
    if (!hasShared) return undefined;

    const usedSlots = new Set<number>();
    const result: Record<string, number> = Object.create(null);

    // Respect any explicit slots on the panel plot first
    if (p.plot?.entitySlots) {
      for (const [k, v] of Object.entries(p.plot.entitySlots)) {
        result[k] = v;
        usedSlots.add(v);
      }
    }
    // Assign canonical slots to shared entities
    for (const name of names) {
      if (Object.prototype.hasOwnProperty.call(result, name)) continue;
      const sharedSlot = sharedSlotMap.get(name);
      if (sharedSlot !== undefined) {
        result[name] = sharedSlot;
        usedSlots.add(sharedSlot);
      }
    }
    // Assign non-colliding slots to local unshared entities in this panel
    let nextSlot = 0;
    for (const name of names) {
      if (Object.prototype.hasOwnProperty.call(result, name)) continue;
      while (usedSlots.has(nextSlot)) nextSlot++;
      result[name] = nextSlot;
      usedSlots.add(nextSlot);
      nextSlot++;
    }
    return result;
  });
}

function measurePanelHeader(badge: string, panel: PanelSpec): { width: number; height: number } {
  const hasHeader = Boolean(badge || panel.title || panel.subtitle);
  if (!hasHeader) return { width: 0, height: 0 };

  const badgeM = badge ? measureRichLine(badge, 12.5, true) : { width: 0, height: 0 };
  const titleM = panel.title ? measureRichLine(panel.title, 12.5, true) : { width: 0, height: 0 };
  const subM = panel.subtitle ? measureRichLine(panel.subtitle, 10.5, false) : { width: 0, height: 0 };

  const topLineW = badgeM.width + (badge && panel.title ? 8 : 0) + titleM.width;
  const width = Math.ceil(Math.max(topLineW, subM.width) + 28);
  const topLineH = Math.max(badgeM.height, titleM.height, 16);
  const height = Math.ceil(topLineH + (panel.subtitle ? subM.height + 6 : 0) + 14);
  return { width, height };
}

export async function layoutPanels(
  spec: DiagramSpec,
  layoutSingle: (subSpec: DiagramSpec) => Promise<DiagramLayout>
): Promise<DiagramLayout> {
  const panelSpecs = spec.panels ?? [];
  const sysDefaults = spec.system ? getDesignSystem(spec.system).panelDefaults : undefined;
  const theme = getTheme(spec.theme);
  const cfg = spec.panelLayout ?? {
    gap: sysDefaults?.gap ?? 22,
    alignHeights: true,
  };

  const gap = spec.panelLayout?.gap ?? sysDefaults?.gap ?? 22;
  const labelStyle = cfg.labelStyle ?? sysDefaults?.labelStyle ?? theme.panelLabelStyle ?? 'lower-paren';
  const labelPosition: PanelLabelPosition =
    cfg.labelPosition ?? sysDefaults?.labelPosition ?? theme.panelLabelPosition ?? 'top';
  const frame: PanelFrameStyle =
    cfg.frame ?? sysDefaults?.frame ?? theme.panelFrame ?? (theme.category === 'paper' ? 'none' : 'subtle');
  const alignHeights = cfg.alignHeights ?? true;
  const columns = Math.min(
    Math.max(1, cfg.columns ?? (panelSpecs.length <= 3 ? panelSpecs.length : 2)),
    Math.max(1, panelSpecs.length)
  );

  // Compute per-panel Color Threading slots (shared entities locked, local entities non-colliding)
  const panelEntitySlots = computePanelEntitySlots(panelSpecs);

  // Lay out every sub-panel in parallel
  const subLayouts = await Promise.all(
    panelSpecs.map((panel, i) => layoutSingle(buildSubPanelSpec(spec, panel, panelEntitySlots[i])))
  );

  // Pack panels into rows respecting colSpan
  interface PackedItem {
    index: number;
    spec: PanelSpec;
    badge: string;
    layout: DiagramLayout;
    row: number;
    col: number;
    colSpan: number;
    headerW: number;
    headerH: number;
    naturalW: number;
    naturalH: number;
  }

  const packed: PackedItem[] = [];
  let curRow = 0;
  let curCol = 0;
  for (let i = 0; i < panelSpecs.length; i++) {
    const panel = panelSpecs[i];
    const span = Math.min(columns, Math.max(1, panel.colSpan ?? 1));
    if (curCol + span > columns) {
      curRow++;
      curCol = 0;
    }
    const badge = formatPanelBadge(i, labelStyle, panel.label);
    const hdr = measurePanelHeader(badge, panel);
    const sub = subLayouts[i];
    const frameInset = frame === 'none' ? 4 : 12;
    const naturalW = Math.ceil(Math.max(sub.width + frameInset * 2, hdr.width));
    const naturalH = Math.ceil(hdr.height + sub.height + frameInset);
    packed.push({
      index: i,
      spec: panel,
      badge,
      layout: sub,
      row: curRow,
      col: curCol,
      colSpan: span,
      headerW: hdr.width,
      headerH: hdr.height,
      naturalW,
      naturalH,
    });
    curCol += span;
    if (curCol >= columns) {
      curRow++;
      curCol = 0;
    }
  }

  // Compute balanced column widths
  const colWidths = Array.from({ length: columns }, () => 0);
  for (const item of packed) {
    if (item.colSpan === 1) {
      colWidths[item.col] = Math.max(colWidths[item.col], item.naturalW);
    }
  }
  // Ensure every column has a sensible base width if only multi-span panels touched it
  const fallbackColW =
    colWidths.some((w) => w > 0)
      ? Math.max(...colWidths)
      : Math.ceil(Math.max(...packed.map((p) => p.naturalW / p.colSpan), 320));
  for (let c = 0; c < columns; c++) {
    if (colWidths[c] === 0) colWidths[c] = fallbackColW;
  }
  // Expand spanned columns proportionally if a colSpan > 1 panel needs more horizontal room
  for (const item of packed) {
    if (item.colSpan <= 1) continue;
    const spanCols = colWidths.slice(item.col, item.col + item.colSpan);
    const currentSpanW =
      spanCols.reduce((a, b) => a + b, 0) + gap * (item.colSpan - 1);
    if (item.naturalW > currentSpanW) {
      const deficit = item.naturalW - currentSpanW;
      const total = spanCols.reduce((a, b) => a + b, 0) || 1;
      for (let k = 0; k < item.colSpan; k++) {
        colWidths[item.col + k] += Math.ceil((deficit * spanCols[k]) / total);
      }
    }
  }

  // Refit auto-sized plot panels to gracefully fill their assigned column width
  const frameInset = frame === 'none' ? 4 : 12;
  await Promise.all(
    packed.map(async (item) => {
      if (!item.spec.plot || item.spec.plot.width !== undefined) return;
      const targetColW =
        colWidths.slice(item.col, item.col + item.colSpan).reduce((a, b) => a + b, 0) +
        gap * (item.colSpan - 1);
      const targetInnerW = Math.floor(targetColW - frameInset * 2);
      if (targetInnerW > item.layout.width + 24) {
        const resizedSpec = buildSubPanelSpec(
          spec,
          {
            ...item.spec,
            plot: { ...item.spec.plot, width: targetInnerW },
          },
          panelEntitySlots[item.index]
        );
        const resized = await layoutSingle(resizedSpec);
        item.layout = resized;
        item.naturalW = Math.ceil(Math.max(resized.width + frameInset * 2, item.headerW));
        item.naturalH = Math.ceil(item.headerH + resized.height + frameInset);
      }
    })
  );

  // Compute row heights
  const numRows = packed.reduce((m, p) => Math.max(m, p.row + 1), 0);
  const rowHeights = Array.from({ length: numRows }, () => 0);
  for (const item of packed) {
    rowHeights[item.row] = Math.max(rowHeights[item.row], item.naturalH);
  }

  const pad = spec.padding ?? 32;
  const titleM = spec.title ? measureRichLine(spec.title, 17, true) : null;
  const subM = spec.subtitle ? measureRichLine(spec.subtitle, 12, false) : null;
  const captionM = spec.caption ? measureRichLine(spec.caption, 11.5, false) : null;

  const headerHeight =
    (titleM ? Math.ceil(titleM.height) + 8 : 0) +
    (subM ? Math.ceil(subM.height) + 8 : 0) +
    (titleM || subM ? 10 : 0);
  const footerHeight = captionM ? Math.ceil(captionM.height) + 22 : 0;

  const gridWidth = colWidths.reduce((a, b) => a + b, 0) + gap * Math.max(0, columns - 1);
  const gridHeight = rowHeights.reduce((a, b) => a + b, 0) + gap * Math.max(0, numRows - 1);

  const minHeaderW = Math.max(titleM?.width ?? 0, subM?.width ?? 0, captionM?.width ?? 0);
  const width = Math.ceil(Math.max(gridWidth, minHeaderW) + pad * 2);
  const height = Math.ceil(pad + headerHeight + gridHeight + footerHeight + pad);

  const gridOriginX = Math.round((width - gridWidth) / 2);
  const gridOriginY = pad + headerHeight;

  const colOffsets: number[] = [];
  let cx = gridOriginX;
  for (let c = 0; c < columns; c++) {
    colOffsets.push(cx);
    cx += colWidths[c] + gap;
  }

  const rowOffsets: number[] = [];
  let cy = gridOriginY;
  for (let r = 0; r < numRows; r++) {
    rowOffsets.push(cy);
    cy += rowHeights[r] + gap;
  }

  const positioned: PositionedPanel[] = packed.map((item) => {
    const px = colOffsets[item.col];
    const py = rowOffsets[item.row];
    const pw =
      colWidths.slice(item.col, item.col + item.colSpan).reduce((a, b) => a + b, 0) +
      gap * (item.colSpan - 1);
    const ph = alignHeights ? rowHeights[item.row] : item.naturalH;

    const frameInset = frame === 'none' ? 4 : 12;
    const availW = pw - frameInset * 2;
    const availH = ph - item.headerH - frameInset;
    const contentX = Math.round(px + frameInset + Math.max(0, (availW - item.layout.width) / 2));
    const contentY =
      labelPosition === 'bottom'
        ? Math.round(py + frameInset + Math.max(0, (availH - item.layout.height) / 2))
        : Math.round(py + item.headerH + Math.max(0, (availH - item.layout.height) / 2));

    return {
      index: item.index,
      id: item.spec.id ?? `panel_${item.index + 1}`,
      badge: item.badge,
      spec: item.spec,
      row: item.row,
      col: item.col,
      colSpan: item.colSpan,
      x: px,
      y: py,
      width: pw,
      height: ph,
      headerHeight: item.headerH,
      contentX,
      contentY,
      layout: item.layout,
    };
  });

  const captionY = captionM ? height - pad - captionM.height / 2 : undefined;

  const aggregatedAudit: StyleAuditReport | undefined = spec.system
    ? {
        system: spec.system,
        normalizations: positioned.flatMap((p) =>
          (p.layout.styleAudit?.normalizations ?? []).map((n) => `[${p.id}] ${n}`)
        ),
        violations: positioned.flatMap((p) =>
          (p.layout.styleAudit?.violations ?? []).map((v) => `[${p.id}] ${v}`)
        ),
        suggestions: positioned.flatMap((p) =>
          (p.layout.styleAudit?.suggestions ?? []).map((s) => `[${p.id}] ${s}`)
        ),
      }
    : undefined;

  return {
    system: spec.system,
    styleAudit: aggregatedAudit,
    spec,
    width,
    height,
    offsetX: 0,
    offsetY: 0,
    headerHeight,
    panels: {
      columns,
      gap,
      labelStyle,
      labelPosition,
      frame,
      alignHeights,
      captionY,
      panels: positioned,
    },
    nodes: [],
    groups: [],
    edges: [],
    nodeMap: new Map(),
    groupMap: new Map(),
  };
}

export function renderSystemPanelChromeSvg(
  panel: PositionedPanel,
  frame: PanelFrameStyle,
  labelPosition: PanelLabelPosition,
  defaults: SystemPanelDefaults,
  systemId: DesignSystemId,
  cleanForExport = true
): string {
  const parts: string[] = [];
  const { x, y, width, height, badge, spec } = panel;
  const r = defaults.borderRadius;

  if (frame === 'card' || frame === 'subtle') {
    parts.push(
      `<rect x="${fmt(x)}" y="${fmt(y)}" width="${fmt(width)}" height="${fmt(height)}" rx="${r}" ry="${r}" fill="${defaults.background}" stroke="${defaults.dividerColor ?? '#D1D5DB'}" stroke-width="0.85"/>`
    );
  }

  if (badge || spec.title || spec.subtitle) {
    if (labelPosition === 'bottom') {
      const bottomY = y + height - (spec.subtitle ? 26 : 14);
      const bm = badge ? measureRichLine(badge, 12, true) : { width: 0, height: 0 };
      const tm = spec.title ? measureRichLine(spec.title, 12, false) : { width: 0, height: 0 };
      const gapW = badge && spec.title ? 6 : 0;
      let cursorX = x + (width - (bm.width + gapW + tm.width)) / 2;
      if (badge) {
        parts.push(
          renderRichLineSvg(badge, cursorX + bm.width / 2, bottomY, {
            fontSize: 12,
            fontFamily: defaults.fontFamily,
            fontWeight: 700,
            fill: defaults.titleColor,
          })
        );
        cursorX += bm.width + gapW;
      }
      if (spec.title) {
        parts.push(
          renderRichLineSvg(spec.title, cursorX + tm.width / 2, bottomY, {
            fontSize: 12,
            fontFamily: defaults.fontFamily,
            fontWeight: systemId === 'ml-block' ? 500 : 400,
            fill: defaults.titleColor,
          })
        );
      }
      if (spec.subtitle) {
        parts.push(
          renderRichLineSvg(spec.subtitle, x + width / 2, bottomY + 15, {
            fontSize: 10.5,
            fontFamily: defaults.fontFamily,
            fontWeight: 400,
            fill: defaults.subtitleColor,
          })
        );
      }
    } else {
      const leftPad = frame === 'none' ? 2 : 12;
      let cursorX = x + leftPad;
      const baselineCenterY = y + 15;
      if (badge) {
        const badgeSize = systemId === 'nature-editorial' ? 14 : 12.5;
        const bm = measureRichLine(badge, badgeSize, true);
        parts.push(
          renderRichLineSvg(badge, cursorX + bm.width / 2, baselineCenterY, {
            fontSize: badgeSize,
            fontFamily: defaults.fontFamily,
            fontWeight: 700,
            fill: defaults.titleColor,
          })
        );
        cursorX += bm.width + 8;
      }
      if (spec.title) {
        const tm = measureRichLine(spec.title, 12, systemId !== 'nature-editorial');
        parts.push(
          renderRichLineSvg(spec.title, cursorX + tm.width / 2, baselineCenterY, {
            fontSize: 12,
            fontFamily: defaults.fontFamily,
            fontWeight: systemId === 'nature-editorial' ? 400 : 600,
            fill: defaults.titleColor,
          })
        );
      }
    }
  }

  return cleanForExport
    ? `<g>${parts.join('')}</g>`
    : `<g data-pf-panel-chrome="${escapeXml(panel.id)}">${parts.join('')}</g>`;
}

export function renderPanelChromeSvg(
  panel: PositionedPanel,
  frame: PanelFrameStyle,
  labelPosition: PanelLabelPosition,
  theme: ThemeDefinition,
  cleanForExport = true
): string {
  const parts: string[] = [];
  const { x, y, width, height, badge, spec } = panel;
  const r = theme.borderRadius === 0 ? 0 : Math.max(4, theme.borderRadius);

  if (frame === 'card') {
    parts.push(
      `<rect x="${fmt(x)}" y="${fmt(y)}" width="${fmt(width)}" height="${fmt(height)}" rx="${r}" ry="${r}" fill="${theme.surfaceFill}" stroke="${theme.surfaceBorder}" stroke-width="1.05"/>`
    );
  } else if (frame === 'subtle') {
    parts.push(
      `<rect x="${fmt(x)}" y="${fmt(y)}" width="${fmt(width)}" height="${fmt(height)}" rx="${r}" ry="${r}" fill="${theme.surfaceFill}" fill-opacity="0.45" stroke="${theme.surfaceBorder}" stroke-opacity="0.75" stroke-width="0.95"/>`
    );
  }

  if (badge || spec.title || spec.subtitle) {
    if (labelPosition === 'bottom') {
      // IEEE subfig convention: centered "(a) Panel Title" below the subfigure content
      const bottomY = y + height - (spec.subtitle ? 26 : 14);
      const bm = badge ? measureRichLine(badge, 12, true) : { width: 0, height: 0 };
      const tm = spec.title ? measureRichLine(spec.title, 12, false) : { width: 0, height: 0 };
      const gapW = badge && spec.title ? 6 : 0;
      let cursorX = x + (width - (bm.width + gapW + tm.width)) / 2;
      if (badge) {
        parts.push(
          renderRichLineSvg(badge, cursorX + bm.width / 2, bottomY, {
            fontSize: 12,
            fontFamily: theme.fontFamily,
            fontWeight: 700,
            fill: theme.titleColor,
          })
        );
        cursorX += bm.width + gapW;
      }
      if (spec.title) {
        parts.push(
          renderRichLineSvg(spec.title, cursorX + tm.width / 2, bottomY, {
            fontSize: 12,
            fontFamily: theme.fontFamily,
            fontWeight: 400,
            fill: theme.titleColor,
          })
        );
      }
      if (spec.subtitle) {
        parts.push(
          renderRichLineSvg(spec.subtitle, x + width / 2, bottomY + 15, {
            fontSize: 10.5,
            fontFamily: theme.fontFamily,
            fontWeight: 400,
            fill: theme.subtitleColor,
          })
        );
      }
    } else {
      // Top-left panel label: Nature bold lowercase "a" (no parens) or NeurIPS "(a)" + optional title
      const leftPad = frame === 'none' ? 4 : 14;
      let cursorX = x + leftPad;
      const baselineCenterY = y + 16;
      if (badge) {
        const badgeSize = theme.id === 'nature' ? 13.5 : 12.5;
        const bm = measureRichLine(badge, badgeSize, true);
        parts.push(
          renderRichLineSvg(badge, cursorX + bm.width / 2, baselineCenterY, {
            fontSize: badgeSize,
            fontFamily: theme.fontFamily,
            fontWeight: 700,
            fill: theme.titleColor,
          })
        );
        cursorX += bm.width + 8;
      }
      if (spec.title) {
        const tm = measureRichLine(spec.title, 12.5, true);
        parts.push(
          renderRichLineSvg(spec.title, cursorX + tm.width / 2, baselineCenterY, {
            fontSize: 12.5,
            fontFamily: theme.fontFamily,
            fontWeight: 600,
            fill: theme.titleColor,
          })
        );
      }
      if (spec.subtitle) {
        const sm = measureRichLine(spec.subtitle, 10.5, false);
        parts.push(
          renderRichLineSvg(spec.subtitle, x + leftPad + sm.width / 2, baselineCenterY + 16, {
            fontSize: 10.5,
            fontFamily: theme.fontFamily,
            fontWeight: 400,
            fill: theme.subtitleColor,
          })
        );
      }
    }
  }

  return cleanForExport
    ? `<g>${parts.join('')}</g>`
    : `<g data-pf-panel-chrome="${escapeXml(panel.id)}">${parts.join('')}</g>`;
}
