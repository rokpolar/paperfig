import { isCodeLike, isTensorShape } from '../../core/content';
import { escapeXml, fmt, measureRichLine, renderRichLineSvg } from '../../core/math';
import type {
  DiagramLayout,
  PositionedEdge,
  PositionedGroup,
  PositionedNode,
} from '../../core/schema';
import type { SystemRenderOptions } from '../types';
import type {
  BlueprintNodeMetric,
  BlueprintPoolOverlay,
  BlueprintStepBadge,
  BlueprintSystemData,
  BlueprintWireLegendLayout,
} from './layout';
import { renderSystemsPlotBody } from './plot';
import {
  getRolePalette,
  getWireColor,
  SYS_CANVAS_BG,
  SYS_CASCADE_OFFSET_X,
  SYS_CASCADE_OFFSET_Y,
  SYS_CASCADE_REAR_LAYERS,
  SYS_CELL_STROKE_WIDTH,
  SYS_EDGE_DASH,
  SYS_EDGE_STROKE_WIDTH,
  SYS_GROUP_HEADER_HEIGHT,
  SYS_GROUP_STROKE_WIDTH,
  SYS_INK_MUTED,
  SYS_INK_PRIMARY,
  SYS_MONO_FONT,
  SYS_NODE_STROKE_WIDTH,
  SYS_SANS_FONT,
  SYS_SERIF_FONT,
  SYS_STRATA_SHADES,
  SYS_TIER_BREAK_WIDTH,
} from './tokens';

function sanitizeIdPart(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9_-]/g, '').toLowerCase() || 'ink';
}

function buildArrowPolygon(
  tipX: number,
  tipY: number,
  fromX: number,
  fromY: number,
  color: string,
  length = 8,
  halfWidth = 3.2
): string {
  const dx = tipX - fromX;
  const dy = tipY - fromY;
  const dist = Math.hypot(dx, dy);
  if (dist < 1e-4) return '';
  const ux = dx / dist;
  const uy = dy / dist;
  const bx = tipX - ux * length;
  const by = tipY - uy * length;
  const px = -uy * halfWidth;
  const py = ux * halfWidth;
  const p1x = bx + px;
  const p1y = by + py;
  const p2x = bx - px;
  const p2y = by - py;
  return `<polygon points="${fmt(tipX)},${fmt(tipY)} ${fmt(p1x)},${fmt(p1y)} ${fmt(p2x)},${fmt(p2y)}" fill="${color}" stroke="none"/>`;
}

function shortenPolylineEnds(
  points: Array<{ x: number; y: number }>,
  trimStart: number,
  trimEnd: number
): Array<{ x: number; y: number }> {
  const pts = points.map((p) => ({ x: p.x, y: p.y }));
  if (pts.length < 2) return pts;

  if (trimStart > 0) {
    const a = pts[0];
    const b = pts[1];
    const d = Math.hypot(b.x - a.x, b.y - a.y);
    if (d > trimStart + 1) {
      pts[0] = {
        x: a.x + ((b.x - a.x) / d) * trimStart,
        y: a.y + ((b.y - a.y) / d) * trimStart,
      };
    }
  }
  if (trimEnd > 0) {
    const a = pts[pts.length - 2];
    const b = pts[pts.length - 1];
    const d = Math.hypot(b.x - a.x, b.y - a.y);
    if (d > trimEnd + 1) {
      pts[pts.length - 1] = {
        x: b.x - ((b.x - a.x) / d) * trimEnd,
        y: b.y - ((b.y - a.y) / d) * trimEnd,
      };
    }
  }
  return pts;
}

function renderCascadeRearCards(
  x: number,
  y: number,
  w: number,
  h: number,
  fill: string,
  stroke: string,
  strokeWidth: number
): string {
  const parts: string[] = [];
  for (let layer = SYS_CASCADE_REAR_LAYERS; layer >= 1; layer--) {
    const rx = x + SYS_CASCADE_OFFSET_X * layer;
    const ry = y + SYS_CASCADE_OFFSET_Y * layer;
    parts.push(
      `<rect x="${fmt(rx)}" y="${fmt(ry)}" width="${fmt(w)}" height="${fmt(h)}" fill="${fill}" stroke="${stroke}" stroke-width="${fmt(strokeWidth)}"/>`
    );
  }
  return parts.join('');
}

function renderWireLegendStrip(
  legend: BlueprintWireLegendLayout,
  inlineArrowheads: boolean,
  ensureArrowMarker: (color: string, reversed?: boolean) => string
): string {
  const parts: string[] = [];
  for (const item of legend.items) {
    const y = item.y;
    const x1 = item.x;
    const x2 = item.x + item.swatchWidth;
    const dash = SYS_EDGE_DASH[item.style];
    const dashAttr = dash ? ` stroke-dasharray="${dash}"` : '';

    if (inlineArrowheads) {
      const lx1 = item.arrow === 'both' ? x1 + 5 : x1;
      const lx2 = item.arrow === 'end' || item.arrow === 'both' ? x2 - 5 : x2;
      parts.push(
        `<line x1="${fmt(lx1)}" y1="${fmt(y)}" x2="${fmt(lx2)}" y2="${fmt(y)}" stroke="${item.color}" stroke-width="1.25"${dashAttr}/>`
      );
      if (item.arrow === 'end' || item.arrow === 'both') {
        parts.push(buildArrowPolygon(x2, y, x1, y, item.color, 6.5, 2.7));
      }
      if (item.arrow === 'both') {
        parts.push(buildArrowPolygon(x1, y, x2, y, item.color, 6.5, 2.7));
      }
    } else {
      const endAttr =
        item.arrow === 'end' || item.arrow === 'both'
          ? ` marker-end="url(#${ensureArrowMarker(item.color, false)})"`
          : '';
      const startAttr =
        item.arrow === 'both'
          ? ` marker-start="url(#${ensureArrowMarker(item.color, true)})"`
          : '';
      parts.push(
        `<line x1="${fmt(x1)}" y1="${fmt(y)}" x2="${fmt(x2)}" y2="${fmt(y)}" stroke="${item.color}" stroke-width="1.25"${dashAttr}${startAttr}${endAttr}/>`
      );
    }

    parts.push(
      renderRichLineSvg(item.label, item.labelX, y, {
        fontSize: 9.8,
        fontFamily: SYS_SERIF_FONT,
        fontWeight: 400,
        fill: SYS_INK_PRIMARY,
        align: 'left',
      })
    );
  }
  return `<g>${parts.join('')}</g>`;
}

function renderPoolOverlay(pool: BlueprintPoolOverlay): string {
  const parts: string[] = [];
  // Crisp sharp-cornered dash-dot cross-node pool frame (Mooncake FAST'25 Fig. 1)
  parts.push(
    `<rect x="${fmt(pool.x)}" y="${fmt(pool.y)}" width="${fmt(pool.width)}" height="${fmt(pool.height)}" fill="none" stroke="${pool.color}" stroke-width="1.8" stroke-dasharray="8 3 2 3"/>`
  );
  const pill = pool.labelPill;
  if (pill.width > 0 && pill.height > 0 && pill.text) {
    parts.push(
      `<rect x="${fmt(pill.x)}" y="${fmt(pill.y)}" width="${fmt(pill.width)}" height="${fmt(pill.height)}" fill="#FFFFFF" stroke="${pool.color}" stroke-width="0.85"/>`
    );
    parts.push(
      renderRichLineSvg(pill.text, pill.x + pill.width / 2, pill.y + pill.height / 2, {
        fontSize: 9.2,
        fontFamily: SYS_SANS_FONT,
        fontWeight: 700,
        fill: pool.color,
        align: 'center',
      })
    );
  }
  return `<g>${parts.join('')}</g>`;
}

function renderGroupEnclosure(group: PositionedGroup): string {
  const g = group.spec;
  const pal = getRolePalette(g.role);
  const fill = g.style === 'subtle' ? '#F7F8F9' : pal.groupFill;
  const stroke = pal.stroke;
  const dashAttr = g.style === 'dashed' ? ' stroke-dasharray="5 3.5"' : '';
  const opacityAttr = g.dimmed ? ' opacity="0.45"' : '';

  const parts: string[] = [];

  if (g.cascade) {
    parts.push(
      renderCascadeRearCards(
        group.x,
        group.y,
        group.width,
        group.height,
        fill,
        stroke,
        SYS_GROUP_STROKE_WIDTH
      )
    );
  }

  // Sharp 0px outer enclosure
  parts.push(
    `<rect x="${fmt(group.x)}" y="${fmt(group.y)}" width="${fmt(group.width)}" height="${fmt(group.height)}" fill="${fill}" stroke="${stroke}" stroke-width="${fmt(SYS_GROUP_STROKE_WIDTH)}"${dashAttr}/>`
  );

  // Flush top-left bold header label inside the enclosure (vLLM Worker 0 / MetaDB BE node)
  const title = g.repeat ? `${g.label} (${g.repeat})` : g.label;
  parts.push(
    renderRichLineSvg(title, group.x + 10, group.y + SYS_GROUP_HEADER_HEIGHT / 2 + 1, {
      fontSize: 11.5,
      fontFamily: SYS_SERIF_FONT,
      fontWeight: 700,
      fill: pal.text,
      align: 'left',
    })
  );

  return `<g${opacityAttr}>${parts.join('')}</g>`;
}

function renderStrataNode(node: PositionedNode, metric?: BlueprintNodeMetric): string {
  const spec = node.spec;
  const strata = spec.strata ?? [];
  const pal = getRolePalette(spec.role);
  const stroke = spec.stroke ?? pal.stroke;
  const textColor = spec.textColor ?? pal.text;
  const opacityAttr = spec.dimmed ? ' opacity="0.45"' : '';

  const parts: string[] = [];
  if (spec.cascade) {
    parts.push(
      renderCascadeRearCards(
        node.x,
        node.y,
        node.width,
        node.height,
        '#FFFFFF',
        stroke,
        SYS_NODE_STROKE_WIDTH
      )
    );
  }

  const titleH = metric?.strataTitleHeight ?? 0;
  const defaultShades: Array<'light' | 'mid' | 'dark'> = ['light', 'mid', 'dark'];
  const rowHeights =
    metric?.strataRowHeights ??
    strata.map(() => Math.max(22, (node.height - titleH) / Math.max(1, strata.length)));

  // Scale row heights to exactly fill (node.height - titleH) with 0px gap
  const rawSum = rowHeights.reduce((a, b) => a + b, 0);
  const availH = Math.max(1, node.height - titleH);
  const scale = rawSum > 0 ? availH / rawSum : 1;

  let curY = node.y;

  // Optional crisp white header band above strata
  if (titleH > 0 && metric && metric.labelLines.length > 0) {
    parts.push(
      `<rect x="${fmt(node.x)}" y="${fmt(curY)}" width="${fmt(node.width)}" height="${fmt(titleH)}" fill="#FFFFFF" stroke="none"/>`
    );
    const totalLH = metric.labelLines.reduce((s, l) => s + l.height, 0);
    let ly = curY + (titleH - totalLH) / 2;
    for (const line of metric.labelLines) {
      parts.push(
        renderRichLineSvg(line.text, node.x + node.width / 2, ly + line.height / 2, {
          fontSize: 12,
          fontFamily: SYS_SERIF_FONT,
          fontWeight: 700,
          fill: textColor,
          align: 'center',
        })
      );
      ly += line.height;
    }
    curY += titleH;
  }

  // Zero-gap flush-stacked strata rows
  strata.forEach((st, idx) => {
    const rh =
      idx === strata.length - 1
        ? node.y + node.height - curY
        : rowHeights[idx] * scale;
    const shadeKey = st.shade ?? defaultShades[Math.min(idx, defaultShades.length - 1)];
    const fill = SYS_STRATA_SHADES[shadeKey];
    parts.push(
      `<rect x="${fmt(node.x)}" y="${fmt(curY)}" width="${fmt(node.width)}" height="${fmt(rh)}" fill="${fill}" stroke="none"/>`
    );
    if (idx > 0 || titleH > 0) {
      parts.push(
        `<line x1="${fmt(node.x)}" y1="${fmt(curY)}" x2="${fmt(node.x + node.width)}" y2="${fmt(curY)}" stroke="${stroke}" stroke-width="${fmt(SYS_CELL_STROKE_WIDTH)}"/>`
      );
    }

    if (st.sublabel) {
      const topY = curY + rh * 0.36;
      const botY = curY + rh * 0.72;
      parts.push(
        renderRichLineSvg(st.label, node.x + node.width / 2, topY, {
          fontSize: 10.5,
          fontFamily: SYS_SERIF_FONT,
          fontWeight: 600,
          fill: textColor,
          align: 'center',
        })
      );
      parts.push(
        renderRichLineSvg(st.sublabel, node.x + node.width / 2, botY, {
          fontSize: 8.8,
          fontFamily: isCodeLike(st.sublabel) ? SYS_MONO_FONT : SYS_SERIF_FONT,
          fontWeight: 400,
          fill: SYS_INK_MUTED,
          align: 'center',
        })
      );
    } else {
      parts.push(
        renderRichLineSvg(st.label, node.x + node.width / 2, curY + rh / 2, {
          fontSize: 10.5,
          fontFamily: SYS_SERIF_FONT,
          fontWeight: 500,
          fill: textColor,
          align: 'center',
        })
      );
    }

    curY += rh;
  });

  // Crisp outer black ink frame
  const dashAttr = spec.dashed ? ' stroke-dasharray="5 3.5"' : '';
  parts.push(
    `<rect x="${fmt(node.x)}" y="${fmt(node.y)}" width="${fmt(node.width)}" height="${fmt(node.height)}" fill="none" stroke="${stroke}" stroke-width="${fmt(SYS_NODE_STROKE_WIDTH)}"${dashAttr}/>`
  );

  return `<g${opacityAttr}>${parts.join('')}</g>`;
}

function renderTableNode(node: PositionedNode, metric?: BlueprintNodeMetric): string {
  const spec = node.spec;
  const tbl = spec.table!;
  const pal = getRolePalette(spec.role);
  const bgFill = spec.color ?? (spec.role === 'neutral' ? '#EEF2F5' : pal.leafFill);
  const stroke = spec.stroke ?? pal.stroke;
  const textColor = spec.textColor ?? pal.text;
  const headerFill = pal.tableHeaderFill;
  const opacityAttr = spec.dimmed ? ' opacity="0.45"' : '';

  const parts: string[] = [];
  if (spec.cascade) {
    parts.push(
      renderCascadeRearCards(
        node.x,
        node.y,
        node.width,
        node.height,
        bgFill,
        stroke,
        SYS_NODE_STROKE_WIDTH
      )
    );
  }

  // Outer sharp container box
  const dashAttr = spec.dashed ? ' stroke-dasharray="5 3.5"' : '';
  parts.push(
    `<rect x="${fmt(node.x)}" y="${fmt(node.y)}" width="${fmt(node.width)}" height="${fmt(node.height)}" fill="${bgFill}" stroke="${stroke}" stroke-width="${fmt(SYS_NODE_STROKE_WIDTH)}"${dashAttr}/>`
  );

  const labelLines = metric?.labelLines ?? [];
  const subLines = metric?.subLines ?? [];
  const titleBlockH = metric?.headerHeight ?? (labelLines.length > 0 ? 24 : 8);

  // Title above embedded grid
  if (labelLines.length > 0) {
    const totalLH = labelLines.reduce((s, l) => s + l.height, 0);
    let ly = node.y + (titleBlockH - totalLH) / 2;
    for (const line of labelLines) {
      parts.push(
        renderRichLineSvg(line.text, node.x + node.width / 2, ly + line.height / 2, {
          fontSize: 12,
          fontFamily: SYS_SERIF_FONT,
          fontWeight: 700,
          fill: textColor,
          align: 'center',
        })
      );
      ly += line.height;
    }
  }

  const colCount = Math.max(
    tbl.headers?.length ?? 0,
    ...tbl.rows.map((r) => r.length),
    1
  );
  const padX = 9;
  const tableX = node.x + padX;
  const tableW = Math.max(20, node.width - padX * 2);
  const rawCols = metric?.tableColWidths ?? Array(colCount).fill(tableW / colCount);
  const colSum = rawCols.reduce((a, b) => a + b, 0);
  const colWidths = rawCols.map((w) => (w / Math.max(1, colSum)) * tableW);

  const headerH = tbl.headers && tbl.headers.length > 0 ? (metric?.tableHeaderHeight ?? 22) : 0;
  const rowH = metric?.tableRowHeight ?? 20;
  const tableY = node.y + titleBlockH;
  const tableH = headerH + tbl.rows.length * rowH;

  let curY = tableY;

  // Shaded header row
  if (tbl.headers && tbl.headers.length > 0) {
    parts.push(
      `<rect x="${fmt(tableX)}" y="${fmt(curY)}" width="${fmt(tableW)}" height="${fmt(headerH)}" fill="${headerFill}" stroke="none"/>`
    );
    let cx = tableX;
    for (let c = 0; c < colCount; c++) {
      const cw = colWidths[c];
      const hText = tbl.headers[c] ?? '';
      if (hText) {
        parts.push(
          renderRichLineSvg(hText, cx + cw / 2, curY + headerH / 2, {
            fontSize: 9.4,
            fontFamily: SYS_SANS_FONT,
            fontWeight: 700,
            fill: textColor,
            align: 'center',
          })
        );
      }
      cx += cw;
    }
    curY += headerH;
  }

  // Zero-gap contiguous data rows with optional per-cell fill tints
  tbl.rows.forEach((row, rIdx) => {
    let cx = tableX;
    for (let c = 0; c < colCount; c++) {
      const cw = colWidths[c];
      const cellFill = tbl.cellFills?.[rIdx]?.[c] ?? '#FFFFFF';
      parts.push(
        `<rect x="${fmt(cx)}" y="${fmt(curY)}" width="${fmt(cw)}" height="${fmt(rowH)}" fill="${cellFill}" stroke="none"/>`
      );
      const val = row[c] ?? '';
      if (val) {
        parts.push(
          renderRichLineSvg(val, cx + cw / 2, curY + rowH / 2, {
            fontSize: 9.2,
            fontFamily: isCodeLike(val) ? SYS_MONO_FONT : SYS_SANS_FONT,
            fontWeight: 400,
            fill: textColor,
            align: 'center',
          })
        );
      }
      cx += cw;
    }
    curY += rowH;
  });

  // Crisp 1px #000000 internal horizontal & vertical gridlines + outer table border
  const gridSegs: string[] = [];
  if (headerH > 0) {
    gridSegs.push(`M${fmt(tableX)} ${fmt(tableY + headerH)} H${fmt(tableX + tableW)}`);
  }
  for (let r = 1; r < tbl.rows.length; r++) {
    const gy = tableY + headerH + r * rowH;
    gridSegs.push(`M${fmt(tableX)} ${fmt(gy)} H${fmt(tableX + tableW)}`);
  }
  let gx = tableX;
  for (let c = 0; c < colCount - 1; c++) {
    gx += colWidths[c];
    gridSegs.push(`M${fmt(gx)} ${fmt(tableY)} V${fmt(tableY + tableH)}`);
  }
  if (gridSegs.length > 0) {
    parts.push(
      `<path d="${gridSegs.join(' ')}" fill="none" stroke="${stroke}" stroke-width="${fmt(SYS_CELL_STROKE_WIDTH)}"/>`
    );
  }
  parts.push(
    `<rect x="${fmt(tableX)}" y="${fmt(tableY)}" width="${fmt(tableW)}" height="${fmt(tableH)}" fill="none" stroke="${stroke}" stroke-width="${fmt(SYS_CELL_STROKE_WIDTH)}"/>`
  );

  // Optional caption/sublabel below embedded table (e.g., "Block tables")
  if (subLines.length > 0) {
    let sy = tableY + tableH + 4;
    for (const sl of subLines) {
      parts.push(
        renderRichLineSvg(sl.text, node.x + node.width / 2, sy + sl.height / 2, {
          fontSize: 9.8,
          fontFamily: sl.mono ? SYS_MONO_FONT : SYS_SERIF_FONT,
          fontWeight: 500,
          fill: textColor,
          align: 'center',
        })
      );
      sy += sl.height;
    }
  }

  return `<g${opacityAttr}>${parts.join('')}</g>`;
}

function renderLeafNode(node: PositionedNode, metric?: BlueprintNodeMetric): string {
  const spec = node.spec;

  if (spec.kind === 'ellipsis') {
    return `<g>${renderRichLineSvg('· · ·', node.x + node.width / 2, node.y + node.height / 2, {
      fontSize: 18,
      fontFamily: SYS_SERIF_FONT,
      fontWeight: 700,
      fill: SYS_INK_PRIMARY,
      align: 'center',
    })}</g>`;
  }

  if (spec.kind === 'strata' && spec.strata && spec.strata.length > 0) {
    return renderStrataNode(node, metric);
  }

  if (spec.kind === 'table' && spec.table && spec.table.rows.length > 0) {
    return renderTableNode(node, metric);
  }

  const pal = getRolePalette(spec.role);
  const fill = spec.color ?? pal.leafFill;
  const stroke = spec.stroke ?? pal.stroke;
  const textColor = spec.textColor ?? pal.text;
  const dashAttr = spec.dashed ? ' stroke-dasharray="5 3.5"' : '';
  const opacityAttr = spec.dimmed ? ' opacity="0.45"' : '';

  const parts: string[] = [];

  if (spec.cascade) {
    parts.push(
      renderCascadeRearCards(
        node.x,
        node.y,
        node.width,
        node.height,
        fill,
        stroke,
        SYS_NODE_STROKE_WIDTH
      )
    );
  }

  if (spec.shape === 'cylinder') {
    const ry = Math.min(8, node.height * 0.16);
    const rx = node.width / 2;
    const cx = node.x + rx;
    const topY = node.y + ry;
    const botY = node.y + node.height - ry;
    parts.push(
      `<path d="M${fmt(node.x)} ${fmt(topY)} V${fmt(botY)} A${fmt(rx)} ${fmt(ry)} 0 0 0 ${fmt(node.x + node.width)} ${fmt(botY)} V${fmt(topY)} Z" fill="${fill}" stroke="${stroke}" stroke-width="${fmt(SYS_NODE_STROKE_WIDTH)}"${dashAttr}/>`
    );
    parts.push(
      `<ellipse cx="${fmt(cx)}" cy="${fmt(topY)}" rx="${fmt(rx)}" ry="${fmt(ry)}" fill="${fill}" stroke="${stroke}" stroke-width="${fmt(SYS_NODE_STROKE_WIDTH)}"${dashAttr}/>`
    );
  } else if (spec.shape === 'diamond') {
    const cx = node.x + node.width / 2;
    const cy = node.y + node.height / 2;
    const pts = `${fmt(cx)},${fmt(node.y)} ${fmt(node.x + node.width)},${fmt(cy)} ${fmt(cx)},${fmt(node.y + node.height)} ${fmt(node.x)},${fmt(cy)}`;
    parts.push(
      `<polygon points="${pts}" fill="${fill}" stroke="${stroke}" stroke-width="${fmt(SYS_NODE_STROKE_WIDTH)}"${dashAttr}/>`
    );
  } else if (spec.shape === 'circle') {
    const cx = node.x + node.width / 2;
    const cy = node.y + node.height / 2;
    const r = Math.min(node.width, node.height) / 2;
    parts.push(
      `<circle cx="${fmt(cx)}" cy="${fmt(cy)}" r="${fmt(r)}" fill="${fill}" stroke="${stroke}" stroke-width="${fmt(SYS_NODE_STROKE_WIDTH)}"${dashAttr}/>`
    );
  } else {
    // Sharp 0px black-ink hardware/systems rectangle (also handles stack/tensor crisp style)
    if (spec.shape === 'stack' && !spec.cascade) {
      parts.push(
        renderCascadeRearCards(
          node.x,
          node.y,
          node.width,
          node.height,
          fill,
          stroke,
          SYS_NODE_STROKE_WIDTH
        )
      );
    }
    parts.push(
      `<rect x="${fmt(node.x)}" y="${fmt(node.y)}" width="${fmt(node.width)}" height="${fmt(node.height)}" fill="${fill}" stroke="${stroke}" stroke-width="${fmt(SYS_NODE_STROKE_WIDTH)}"${dashAttr}/>`
    );
  }

  // Render label, sublabel, and concise details
  const labelLines = metric?.labelLines ?? [
    { text: spec.label, width: node.width - 16, height: 15.5 },
  ];
  const subLines = metric?.subLines ?? [];
  const detailLines = metric?.detailLines ?? [];

  const labelH = labelLines.reduce((s, l) => s + l.height, 0);
  const subH = subLines.length > 0 ? 3 + subLines.reduce((s, l) => s + l.height, 0) : 0;
  const headerH = labelH + subH;
  const detailsH =
    detailLines.length > 0 ? 10 + detailLines.reduce((s, l) => s + l.height, 0) : 0;
  const totalContentH = headerH + detailsH;

  const extraTop = spec.shape === 'cylinder' ? Math.min(6, node.height * 0.12) : 0;
  let curY = node.y + extraTop + (node.height - extraTop - totalContentH) / 2;
  const cx = node.x + node.width / 2;

  for (const line of labelLines) {
    parts.push(
      renderRichLineSvg(line.text, cx, curY + line.height / 2, {
        fontSize: 12,
        fontFamily: SYS_SERIF_FONT,
        fontWeight: 700,
        fill: textColor,
        align: 'center',
      })
    );
    curY += line.height;
  }

  if (subLines.length > 0) {
    curY += 3;
    for (const sl of subLines) {
      parts.push(
        renderRichLineSvg(sl.text, cx, curY + sl.height / 2, {
          fontSize: 9.8,
          fontFamily: sl.mono ? SYS_MONO_FONT : SYS_SERIF_FONT,
          fontWeight: 400,
          fill: SYS_INK_MUTED,
          align: 'center',
        })
      );
      curY += sl.height;
    }
  }

  if (detailLines.length > 0) {
    curY += 5;
    parts.push(
      `<line x1="${fmt(node.x + 8)}" y1="${fmt(curY)}" x2="${fmt(node.x + node.width - 8)}" y2="${fmt(curY)}" stroke="${stroke}" stroke-width="0.7" stroke-opacity="0.35"/>`
    );
    curY += 5;
    for (const dl of detailLines) {
      parts.push(
        renderRichLineSvg(dl.text, cx, curY + dl.height / 2, {
          fontSize: 9.4,
          fontFamily: dl.mono ? SYS_MONO_FONT : SYS_SERIF_FONT,
          fontWeight: 400,
          fill: textColor,
          align: 'center',
        })
      );
      curY += dl.height;
    }
  }

  return `<g${opacityAttr}>${parts.join('')}</g>`;
}

function renderOrthogonalEdge(
  edge: PositionedEdge,
  stepBadge: BlueprintStepBadge | undefined,
  inlineArrowheads: boolean,
  ensureArrowMarker: (color: string, reversed?: boolean) => string
): string {
  if (edge.points.length < 2) return '';
  const color = getWireColor(edge.spec.role);
  const style = edge.spec.style ?? 'solid';
  const arrow = edge.spec.arrow ?? 'end';
  const dash = SYS_EDGE_DASH[style];
  const dashAttr = dash ? ` stroke-dasharray="${dash}"` : '';

  const parts: string[] = [];

  if (inlineArrowheads) {
    const trimmed = shortenPolylineEnds(
      edge.points,
      arrow === 'both' ? 5.5 : 0,
      arrow === 'end' || arrow === 'both' ? 5.5 : 0
    );
    const d = trimmed
      .map((pt, i) => `${i === 0 ? 'M' : 'L'}${fmt(pt.x)} ${fmt(pt.y)}`)
      .join(' ');
    parts.push(
      `<path d="${d}" fill="none" stroke="${color}" stroke-width="${fmt(SYS_EDGE_STROKE_WIDTH)}" stroke-linejoin="miter"${dashAttr}/>`
    );
    if (arrow === 'end' || arrow === 'both') {
      const tip = edge.points[edge.points.length - 1];
      const prev = edge.points[edge.points.length - 2];
      parts.push(buildArrowPolygon(tip.x, tip.y, prev.x, prev.y, color, 7.5, 3.0));
    }
    if (arrow === 'both') {
      const tip = edge.points[0];
      const next = edge.points[1];
      parts.push(buildArrowPolygon(tip.x, tip.y, next.x, next.y, color, 7.5, 3.0));
    }
  } else {
    const d = edge.points
      .map((pt, i) => `${i === 0 ? 'M' : 'L'}${fmt(pt.x)} ${fmt(pt.y)}`)
      .join(' ');
    const endAttr =
      arrow === 'end' || arrow === 'both'
        ? ` marker-end="url(#${ensureArrowMarker(color, false)})"`
        : '';
    const startAttr =
      arrow === 'both'
        ? ` marker-start="url(#${ensureArrowMarker(color, true)})"`
        : '';
    parts.push(
      `<path d="${d}" fill="none" stroke="${color}" stroke-width="${fmt(SYS_EDGE_STROKE_WIDTH)}" stroke-linejoin="miter"${dashAttr}${startAttr}${endAttr}/>`
    );
  }

  // White-backed inline edge label
  if (edge.spec.label && edge.labelBox) {
    const lb = edge.labelBox;
    parts.push(
      `<rect x="${fmt(lb.x)}" y="${fmt(lb.y)}" width="${fmt(lb.width)}" height="${fmt(lb.height)}" fill="#FFFFFF" stroke="none"/>`
    );
    const mono = isTensorShape(edge.spec.label);
    parts.push(
      renderRichLineSvg(edge.spec.label, lb.x + lb.width / 2, lb.y + lb.height / 2, {
        fontSize: 9.5,
        fontFamily: mono ? SYS_MONO_FONT : SYS_SERIF_FONT,
        fontWeight: 500,
        fill: color === '#000000' ? SYS_INK_PRIMARY : color,
        align: 'center',
      })
    );
  }

  // Circled execution step badge (`① ② ③`) directly on the wire
  if (stepBadge) {
    parts.push(
      `<circle cx="${fmt(stepBadge.x)}" cy="${fmt(stepBadge.y)}" r="${fmt(stepBadge.r)}" fill="#FFFFFF" stroke="${SYS_INK_PRIMARY}" stroke-width="1.1"/>`
    );
    parts.push(
      renderRichLineSvg(stepBadge.text, stepBadge.x, stepBadge.y, {
        fontSize: 9.5,
        fontFamily: SYS_SANS_FONT,
        fontWeight: 700,
        fill: SYS_INK_PRIMARY,
        align: 'center',
      })
    );
  }

  return `<g>${parts.join('')}</g>`;
}

/**
 * Renders `<defs>` + inner body SVG for `systems-blueprint` (diagrams AND plots).
 */
export function renderSystemsBlueprintBody(
  layout: DiagramLayout,
  opts?: SystemRenderOptions
): { defs: string; body: string } {
  const sysData = layout.systemData as BlueprintSystemData | undefined;

  if (sysData?.sysPlot) {
    return renderSystemsPlotBody(layout, opts);
  }

  const idPrefix = opts?.idPrefix ?? 'sys-';
  const inlineArrowheads = Boolean(opts?.inlineArrowheads);

  const markerDefs: string[] = [];
  const markerIds = new Map<string, string>();

  const ensureArrowMarker = (color: string, reversed = false): string => {
    const key = `${color}|${reversed ? 'rev' : 'fwd'}`;
    let id = markerIds.get(key);
    if (!id) {
      id = `${idPrefix}arr-${sanitizeIdPart(color)}-${reversed ? 's' : 'e'}`;
      markerIds.set(key, id);
      if (reversed) {
        markerDefs.push(
          `<marker id="${escapeXml(id)}" viewBox="0 0 10 8" refX="1.2" refY="4" markerWidth="7.5" markerHeight="6" orient="auto"><polygon points="10,0.6 0,4 10,7.4" fill="${color}"/></marker>`
        );
      } else {
        markerDefs.push(
          `<marker id="${escapeXml(id)}" viewBox="0 0 10 8" refX="8.8" refY="4" markerWidth="7.5" markerHeight="6" orient="auto"><polygon points="0,0.6 10,4 0,7.4" fill="${color}"/></marker>`
        );
      }
    }
    return id;
  };

  const parts: string[] = [];

  // 1. Canvas background
  if (!opts?.transparent) {
    parts.push(
      `<rect x="0" y="0" width="${fmt(layout.width)}" height="${fmt(layout.height)}" fill="${SYS_CANVAS_BG}"/>`
    );
  }

  // 2. Document Title & Subtitle
  const canvasPad = Math.max(20, layout.spec.padding ?? 28);
  let headerY = canvasPad;
  if (layout.spec.title) {
    const tm = measureRichLine(layout.spec.title, 14.5, true, 'serif');
    parts.push(
      renderRichLineSvg(layout.spec.title, layout.width / 2, headerY + tm.height / 2, {
        fontSize: 14.5,
        fontFamily: SYS_SERIF_FONT,
        fontWeight: 700,
        fill: SYS_INK_PRIMARY,
        align: 'center',
      })
    );
    headerY += tm.height + 4;
  }
  if (layout.spec.subtitle) {
    const sm = measureRichLine(layout.spec.subtitle, 10.5, false, 'serif');
    parts.push(
      renderRichLineSvg(layout.spec.subtitle, layout.width / 2, headerY + sm.height / 2, {
        fontSize: 10.5,
        fontFamily: SYS_SERIF_FONT,
        fontWeight: 400,
        fill: SYS_INK_MUTED,
        align: 'center',
      })
    );
  }

  // 3. Top Wire-Semantics Legend Strip
  if (sysData?.wireLegend && sysData.wireLegend.items.length > 0) {
    parts.push(renderWireLegendStrip(sysData.wireLegend, inlineArrowheads, ensureArrowMarker));
  }

  // 4. Tier Break Horizontal Dashed Dividers (MetaDB style)
  for (const tb of sysData?.tierBreaks ?? []) {
    parts.push(
      `<line x1="${fmt(tb.x1)}" y1="${fmt(tb.y)}" x2="${fmt(tb.x2)}" y2="${fmt(tb.y)}" stroke="${SYS_INK_PRIMARY}" stroke-width="${fmt(SYS_TIER_BREAK_WIDTH)}" stroke-dasharray="6 5"/>`
    );
  }

  // 5. Structural Enclosures (groups sorted outer-to-inner)
  for (const group of layout.groups) {
    parts.push(renderGroupEnclosure(group));
  }

  // 6. Hardware/Systems Leaf Modules (strata, table, ellipsis, cascade, crisp boxes)
  const metrics = sysData?.nodeMetrics ?? {};
  for (const node of layout.nodes) {
    parts.push(renderLeafNode(node, metrics[node.spec.id]));
  }

  // 6.5. Cross-Node Dash-Dot Pool Slicing Frames (Mooncake FAST'25 Fig. 1)
  for (const pool of sysData?.poolOverlays ?? []) {
    parts.push(renderPoolOverlay(pool));
  }

  // 7. Strict 90° Orthogonal Bus Wires + White-Backed Labels + Circled Step Badges
  const badges = sysData?.stepBadges ?? {};
  for (const edge of layout.edges) {
    parts.push(renderOrthogonalEdge(edge, badges[edge.id], inlineArrowheads, ensureArrowMarker));
  }

  return {
    defs: markerDefs.join(''),
    body: parts.join('\n'),
  };
}

/**
 * Renders a complete standalone Pure SVG 1.1 document for `systems-blueprint`.
 */
export function renderSystemsBlueprintSvg(
  layout: DiagramLayout,
  opts?: SystemRenderOptions
): string {
  const { defs, body } = renderSystemsBlueprintBody(layout, opts);
  const w = fmt(layout.width);
  const h = fmt(layout.height);
  const defsBlock = defs ? `<defs>${defs}</defs>\n` : '';
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">\n${defsBlock}${body}\n</svg>`;
}
