import { isCodeLike, isTensorShape } from '../../core/content';
import { measureRichLine } from '../../core/math';
import type {
  DiagramLayout,
  DiagramSpec,
  EdgeSpec,
  GroupSpec,
  LayoutDirection,
  NodeSpec,
  PositionedEdge,
  PositionedGroup,
  PositionedNode,
  SemanticRole,
  WireLegendItem,
} from '../../core/schema';
import { layoutSystemsPlot } from './plot';
import { normalizeSystemsBlueprintSpec } from './enforcer';
import {
  getPoolColor,
  getWireColor,
  SYS_CASCADE_OFFSET_X,
  SYS_CASCADE_OFFSET_Y,
  SYS_CASCADE_REAR_LAYERS,
  SYS_GROUP_HEADER_HEIGHT,
  SYS_STEP_BADGE_RADIUS,
} from './tokens';

interface Point {
  x: number;
  y: number;
}

interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

type Side = 'top' | 'bottom' | 'left' | 'right';

export interface BlueprintNodeMetric {
  labelLines: Array<{ text: string; width: number; height: number }>;
  subLines: Array<{ text: string; width: number; height: number; mono: boolean }>;
  detailLines: Array<{ text: string; width: number; height: number; mono: boolean }>;
  headerHeight: number;
  tableColWidths?: number[];
  tableHeaderHeight?: number;
  tableRowHeight?: number;
  strataTitleHeight?: number;
  strataRowHeights?: number[];
}

export interface BlueprintTierBreak {
  y: number;
  x1: number;
  x2: number;
}

export interface BlueprintStepBadge {
  x: number;
  y: number;
  r: number;
  text: string;
}

export interface BlueprintWireLegendLayout {
  y: number;
  height: number;
  items: Array<{
    label: string;
    style: 'solid' | 'dashed' | 'dotted';
    color: string;
    arrow: 'end' | 'both' | 'none';
    x: number;
    y: number;
    swatchWidth: number;
    labelX: number;
    totalWidth: number;
  }>;
}

export interface BlueprintPoolOverlay {
  id: string;
  label: string;
  role: SemanticRole;
  color: string;
  x: number;
  y: number;
  width: number;
  height: number;
  labelPill: {
    x: number;
    y: number;
    width: number;
    height: number;
    text: string;
  };
}

export interface BlueprintSystemData {
  nodeMetrics: Record<string, BlueprintNodeMetric>;
  tierBreaks: BlueprintTierBreak[];
  stepBadges: Record<string, BlueprintStepBadge>;
  poolOverlays?: BlueprintPoolOverlay[];
  wireLegend?: BlueprintWireLegendLayout;
  sysPlot?: unknown;
}

const CASCADE_PAD_X = Math.abs(SYS_CASCADE_OFFSET_X) * SYS_CASCADE_REAR_LAYERS;
const CASCADE_PAD_Y = Math.abs(SYS_CASCADE_OFFSET_Y) * SYS_CASCADE_REAR_LAYERS;

const LABEL_FONT = 12;
const SUB_FONT = 9.8;
const DETAIL_FONT = 9.4;
const TABLE_FONT = 9.4;
const STRATA_FONT = 10.5;
const STRATA_SUB_FONT = 9.0;
const EDGE_LABEL_FONT = 9.5;
const GROUP_TITLE_FONT = 11.5;

function measureBlueprintNode(node: NodeSpec): {
  width: number;
  height: number;
  metric: BlueprintNodeMetric;
} {
  // 1. Repeated-instance ellipsis marker (`· · ·`)
  if (node.kind === 'ellipsis') {
    const w = node.width ?? 54;
    const h = node.height ?? 22;
    return {
      width: w,
      height: h,
      metric: {
        labelLines: [{ text: '· · ·', width: 28, height: 18 }],
        subLines: [],
        detailLines: [],
        headerHeight: h,
      },
    };
  }

  // 2. Zero-gap flush-stacked storage/memory strata (MetaDB MVCC + KV engine)
  if (node.kind === 'strata' && node.strata && node.strata.length > 0) {
    const labelLines = node.label.trim()
      ? node.label.split('\n').map((t) => {
          const m = measureRichLine(t, LABEL_FONT, true, 'serif');
          return { text: t, width: m.width, height: Math.max(16, m.height) };
        })
      : [];
    const strataTitleHeight =
      labelLines.length > 0
        ? labelLines.reduce((s, l) => s + l.height, 0) + 10
        : 0;

    let maxW = Math.max(0, ...labelLines.map((l) => l.width + 24));
    const strataRowHeights: number[] = [];
    for (const st of node.strata) {
      const lm = measureRichLine(st.label, STRATA_FONT, false, 'serif');
      const sm = st.sublabel
        ? measureRichLine(st.sublabel, STRATA_SUB_FONT, false, isCodeLike(st.sublabel) ? 'mono' : 'serif')
        : null;
      maxW = Math.max(maxW, lm.width + 26, (sm?.width ?? 0) + 26);
      const rh = sm ? Math.max(32, lm.height + sm.height + 10) : Math.max(24, lm.height + 10);
      strataRowHeights.push(rh);
    }

    const width = Math.max(142, maxW, node.width ?? 0);
    const height = Math.max(
      strataTitleHeight + strataRowHeights.reduce((a, b) => a + b, 0),
      node.height ?? 0
    );

    return {
      width,
      height,
      metric: {
        labelLines,
        subLines: [],
        detailLines: [],
        headerHeight: strataTitleHeight,
        strataTitleHeight,
        strataRowHeights,
      },
    };
  }

  // 3. Embedded slotted KV / block-table grid (vLLM Block tables / Mooncake KV pool)
  if (node.kind === 'table' && node.table && node.table.rows.length > 0) {
    const tbl = node.table;
    const colCount = Math.max(
      tbl.headers?.length ?? 0,
      ...tbl.rows.map((r) => r.length),
      1
    );
    const colWidths: number[] = Array(colCount).fill(42);
    if (tbl.headers) {
      tbl.headers.forEach((h, c) => {
        const m = measureRichLine(h, TABLE_FONT, true, 'sans');
        colWidths[c] = Math.max(colWidths[c], Math.ceil(m.width + 14));
      });
    }
    for (const row of tbl.rows) {
      row.forEach((cell, c) => {
        const kind = isCodeLike(cell) ? 'mono' : 'sans';
        const m = measureRichLine(cell, TABLE_FONT, false, kind);
        colWidths[c] = Math.max(colWidths[c], Math.ceil(m.width + 14));
      });
    }

    const labelLines = node.label.trim()
      ? node.label.split('\n').map((t) => {
          const m = measureRichLine(t, LABEL_FONT, true, 'serif');
          return { text: t, width: m.width, height: Math.max(16, m.height) };
        })
      : [];
    const subLines = node.sublabel
      ? node.sublabel.split('\n').map((t) => {
          const mono = isCodeLike(t);
          const m = measureRichLine(t, SUB_FONT, false, mono ? 'mono' : 'serif');
          return { text: t, width: m.width, height: Math.max(13, m.height), mono };
        })
      : [];

    const tableW = colWidths.reduce((a, b) => a + b, 0);
    const headerH = tbl.headers && tbl.headers.length > 0 ? 22 : 0;
    const rowH = 20;
    const titleBlockH =
      labelLines.length > 0
        ? labelLines.reduce((s, l) => s + l.height, 0) + 10
        : 8;
    const subBlockH =
      subLines.length > 0
        ? subLines.reduce((s, l) => s + l.height, 0) + 10
        : 8;

    const maxLabelW = Math.max(
      0,
      ...labelLines.map((l) => l.width),
      ...subLines.map((l) => l.width)
    );
    const width = Math.max(tableW + 18, maxLabelW + 24, node.width ?? 0);
    // Distribute any extra width evenly across columns
    const availTableW = width - 18;
    if (availTableW > tableW) {
      const extraPerCol = (availTableW - tableW) / colCount;
      for (let c = 0; c < colCount; c++) {
        colWidths[c] += extraPerCol;
      }
    }

    const height = Math.max(
      titleBlockH + headerH + tbl.rows.length * rowH + subBlockH,
      node.height ?? 0
    );

    return {
      width,
      height,
      metric: {
        labelLines,
        subLines,
        detailLines: [],
        headerHeight: titleBlockH,
        tableColWidths: colWidths,
        tableHeaderHeight: headerH,
        tableRowHeight: rowH,
      },
    };
  }

  // 4. Crisp sharp-cornered hardware/systems leaf box (and cylinder / diamond / circle)
  const labelLines = (node.label || ' ').split('\n').map((t) => {
    const m = measureRichLine(t, LABEL_FONT, true, 'serif');
    return { text: t, width: m.width, height: Math.max(15.5, m.height) };
  });
  const subLines = (node.sublabel ? node.sublabel.split('\n') : []).map((t) => {
    const mono = isCodeLike(t);
    const m = measureRichLine(t, SUB_FONT, false, mono ? 'mono' : 'serif');
    return { text: t, width: m.width, height: Math.max(13, m.height), mono };
  });
  const detailLines = (node.details ?? []).map((t) => {
    const mono = isCodeLike(t);
    const m = measureRichLine(t, DETAIL_FONT, false, mono ? 'mono' : 'serif');
    return { text: t, width: m.width, height: Math.max(14, m.height), mono };
  });

  const labelH = labelLines.reduce((s, l) => s + l.height, 0);
  const subH = subLines.length > 0 ? 3 + subLines.reduce((s, l) => s + l.height, 0) : 0;
  const headerHeight = labelH + subH;
  const detailsH =
    detailLines.length > 0 ? 10 + detailLines.reduce((s, l) => s + l.height, 0) : 0;

  const contentW = Math.max(
    0,
    ...labelLines.map((l) => l.width),
    ...subLines.map((l) => l.width),
    ...detailLines.map((l) => l.width + 10)
  );

  let width = Math.max(88, Math.ceil(contentW + 28));
  let height = Math.max(38, Math.ceil(headerHeight + detailsH + 18));

  if (node.shape === 'circle') {
    const d = Math.max(42, Math.ceil(Math.max(contentW + 16, headerHeight + 14)));
    width = d;
    height = d;
  } else if (node.shape === 'diamond') {
    width = Math.max(96, Math.ceil(contentW * 1.4 + 34));
    height = Math.max(54, Math.ceil((headerHeight + detailsH) * 1.55 + 18));
  } else if (node.shape === 'cylinder') {
    height = Math.max(48, height + 10);
  }

  if (node.width) width = Math.max(width, node.width);
  if (node.height) height = Math.max(height, node.height);

  return {
    width,
    height,
    metric: {
      labelLines,
      subLines,
      detailLines,
      headerHeight,
    },
  };
}

interface LayoutBoxItem {
  id: string;
  kind: 'node' | 'group';
  order: number;
  width: number;
  height: number;
  isEllipsis: boolean;
  isStrata: boolean;
  hasCascade: boolean;
  tierBreak: boolean;
  x: number;
  y: number;
  /** Child boxes relative to this item's (0, 0) if kind === 'group'. */
  placedNodes: Array<{ spec: NodeSpec; x: number; y: number; width: number; height: number }>;
  placedGroups: Array<{
    spec: GroupSpec;
    x: number;
    y: number;
    width: number;
    height: number;
    depth: number;
  }>;
  internalTierBreaks: BlueprintTierBreak[];
}

function groupHeaderTitle(g: GroupSpec): string {
  return g.repeat ? `${g.label} (${g.repeat})` : g.label;
}

/**
 * Cycle-safe longest-path rank assignment for directed graphs.
 */
function assignDagRanks(
  ids: string[],
  edges: Array<{ from: string; to: string }>,
  orderMap: Map<string, number>
): Map<string, number> {
  const idSet = new Set(ids);
  const adj = new Map<string, string[]>();
  for (const id of ids) adj.set(id, []);
  for (const e of edges) {
    if (e.from !== e.to && idSet.has(e.from) && idSet.has(e.to)) {
      const list = adj.get(e.from)!;
      if (!list.includes(e.to)) list.push(e.to);
    }
  }

  // Break cycles via DFS in author order
  const color = new Map<string, 0 | 1 | 2>();
  const dagAdj = new Map<string, string[]>();
  const inDeg = new Map<string, number>();
  for (const id of ids) {
    color.set(id, 0);
    dagAdj.set(id, []);
    inDeg.set(id, 0);
  }

  const dfs = (u: string) => {
    color.set(u, 1);
    const nbrs = [...(adj.get(u) ?? [])].sort(
      (a, b) => (orderMap.get(a) ?? 0) - (orderMap.get(b) ?? 0)
    );
    for (const v of nbrs) {
      if (color.get(v) === 1) continue; // drop back-edge
      dagAdj.get(u)!.push(v);
      inDeg.set(v, (inDeg.get(v) ?? 0) + 1);
      if (color.get(v) === 0) dfs(v);
    }
    color.set(u, 2);
  };

  const sortedIds = [...ids].sort((a, b) => (orderMap.get(a) ?? 0) - (orderMap.get(b) ?? 0));
  for (const id of sortedIds) {
    if (color.get(id) === 0) dfs(id);
  }

  // Kahn's topological sort + longest path rank
  const queue = sortedIds.filter((id) => (inDeg.get(id) ?? 0) === 0);
  const rank = new Map<string, number>();
  for (const id of ids) rank.set(id, 0);

  const topo: string[] = [];
  while (queue.length > 0) {
    const u = queue.shift()!;
    topo.push(u);
    const ru = rank.get(u) ?? 0;
    for (const v of dagAdj.get(u) ?? []) {
      rank.set(v, Math.max(rank.get(v) ?? 0, ru + 1));
      const d = (inDeg.get(v) ?? 1) - 1;
      inDeg.set(v, d);
      if (d === 0) queue.push(v);
    }
  }

  // Compact isolated nodes only if needed (keep rank 0 unless pinned later)
  return rank;
}

/**
 * Lays out a single tier of items along `dir` ('LR' | 'TB' | 'RL' | 'BT') using
 * structured DAG columns / architectural grid packing with generous bus corridors.
 */
function layoutTierItems(
  items: LayoutBoxItem[],
  inducedEdges: Array<{ from: string; to: string }>,
  dir: LayoutDirection,
  rankGap: number,
  itemGap: number,
  isRoot: boolean
): { width: number; height: number } {
  if (items.length === 0) return { width: 0, height: 0 };

  const horizontal = dir === 'LR' || dir === 'RL';
  const reversed = dir === 'RL' || dir === 'BT';

  const itemMap = new Map(items.map((it) => [it.id, it]));
  const orderMap = new Map(items.map((it, idx) => [it.id, idx]));

  const relevantEdges = inducedEdges.filter(
    (e) => e.from !== e.to && itemMap.has(e.from) && itemMap.has(e.to)
  );

  // Determine ranks
  const rankMap = new Map<string, number>();
  if (relevantEdges.length === 0) {
    // No internal edges between siblings:
    // Keep repeated worker stacks / strata vertical when appropriate, or clean horizontal row!
    const hasStrata = items.some((it) => it.isStrata);
    const hasEllipsis = items.some((it) => it.isEllipsis);
    const allGroups = items.every((it) => it.kind === 'group');

    if (!isRoot && !horizontal) {
      items.forEach((it, idx) => rankMap.set(it.id, idx));
    } else if (horizontal && items.length <= 4 && !hasStrata && !(hasEllipsis && allGroups)) {
      // Side-by-side horizontal sub-modules (e.g., Cache Engine | Model Shard 0, or Client | Client | ... | Client)
      items.forEach((it, idx) => rankMap.set(it.id, idx));
    } else if (!horizontal && items.length <= 5) {
      // Clean vertical stack
      items.forEach((it, idx) => rankMap.set(it.id, idx));
    } else if (items.length <= 4) {
      items.forEach((it, idx) => rankMap.set(it.id, idx));
    } else {
      // Balanced 2D architectural grid
      const cols = Math.ceil(Math.sqrt(items.length));
      items.forEach((it, idx) => rankMap.set(it.id, horizontal ? idx % cols : Math.floor(idx / cols)));
    }
  } else {
    const dagRanks = assignDagRanks(
      items.map((it) => it.id),
      relevantEdges,
      orderMap
    );
    for (const [k, v] of dagRanks) rankMap.set(k, v);

    // Pin unconnected ellipsis markers into the repeated-group stack (e.g., Worker 0, Worker 1, ..., Worker N-1)
    // or adjacent sibling's rank so `· · ·` sits naturally between repeated instances.
    const degree = new Map<string, number>();
    for (const e of relevantEdges) {
      degree.set(e.from, (degree.get(e.from) ?? 0) + 1);
      degree.set(e.to, (degree.get(e.to) ?? 0) + 1);
    }
    const groupCountByRank = new Map<number, number>();
    for (const it of items) {
      if (it.kind === 'group') {
        const r = rankMap.get(it.id) ?? 0;
        groupCountByRank.set(r, (groupCountByRank.get(r) ?? 0) + 1);
      }
    }
    let repeatedGroupRank: number | null = null;
    let bestGroupCnt = 1;
    for (const [r, cnt] of groupCountByRank) {
      if (cnt > bestGroupCnt) {
        bestGroupCnt = cnt;
        repeatedGroupRank = r;
      }
    }

    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      if (it.isEllipsis && (degree.get(it.id) ?? 0) === 0) {
        if (repeatedGroupRank !== null) {
          rankMap.set(it.id, repeatedGroupRank);
        } else {
          const prev = i > 0 ? items[i - 1] : null;
          const next = i + 1 < items.length ? items[i + 1] : null;
          const targetRank = prev
            ? (rankMap.get(prev.id) ?? 0)
            : next
              ? (rankMap.get(next.id) ?? 0)
              : 0;
          rankMap.set(it.id, targetRank);
        }
      }
    }
  }

  // Group into rank buckets
  const maxRank = Math.max(0, ...rankMap.values());
  const buckets: LayoutBoxItem[][] = Array.from({ length: maxRank + 1 }, () => []);
  for (const it of items) {
    const r = rankMap.get(it.id) ?? 0;
    buckets[r].push(it);
  }
  const nonEmptyBuckets = buckets.filter((b) => b.length > 0);

  // If a bucket contains an unconnected ellipsis alongside >= 2 repeated groups, place the ellipsis
  // directly before the last group (e.g. Worker 0, Worker 1, · · ·, Worker N - 1).
  for (const b of nonEmptyBuckets) {
    const ellIdx = b.findIndex((it) => it.isEllipsis);
    const groupIndices = b
      .map((it, idx) => (it.kind === 'group' ? idx : -1))
      .filter((idx) => idx >= 0);
    if (ellIdx >= 0 && groupIndices.length >= 2) {
      const [ell] = b.splice(ellIdx, 1);
      const lastGroupIdx = b.reduce((acc, it, idx) => (it.kind === 'group' ? idx : acc), b.length - 1);
      b.splice(lastGroupIdx, 0, ell);
    }
  }

  // Order within each rank using barycenter sweep while preserving ellipsis/author order on ties
  if (relevantEdges.length > 0 && nonEmptyBuckets.length > 1) {
    const preds = new Map<string, string[]>();
    const succs = new Map<string, string[]>();
    for (const it of items) {
      preds.set(it.id, []);
      succs.set(it.id, []);
    }
    for (const e of relevantEdges) {
      preds.get(e.to)?.push(e.from);
      succs.get(e.from)?.push(e.to);
    }

    const posInRank = new Map<string, number>();
    const syncPos = () => {
      for (const b of nonEmptyBuckets) {
        b.forEach((it, idx) => posInRank.set(it.id, idx));
      }
    };
    syncPos();

    for (let pass = 0; pass < 2; pass++) {
      // Forward pass
      for (let r = 1; r < nonEmptyBuckets.length; r++) {
        const b = nonEmptyBuckets[r];
        if (b.some((it) => it.isEllipsis)) continue; // keep explicit ellipsis order intact
        b.sort((a, c) => {
          const pa = preds.get(a.id) ?? [];
          const pc = preds.get(c.id) ?? [];
          const ba =
            pa.length > 0
              ? pa.reduce((s, id) => s + (posInRank.get(id) ?? 0), 0) / pa.length
              : (orderMap.get(a.id) ?? 0);
          const bc =
            pc.length > 0
              ? pc.reduce((s, id) => s + (posInRank.get(id) ?? 0), 0) / pc.length
              : (orderMap.get(c.id) ?? 0);
          return Math.abs(ba - bc) > 0.01
            ? ba - bc
            : (orderMap.get(a.id) ?? 0) - (orderMap.get(c.id) ?? 0);
        });
      }
      syncPos();
      // Backward pass
      for (let r = nonEmptyBuckets.length - 2; r >= 0; r--) {
        const b = nonEmptyBuckets[r];
        if (b.some((it) => it.isEllipsis)) continue;
        b.sort((a, c) => {
          const sa = succs.get(a.id) ?? [];
          const sc = succs.get(c.id) ?? [];
          const ba =
            sa.length > 0
              ? sa.reduce((s, id) => s + (posInRank.get(id) ?? 0), 0) / sa.length
              : (orderMap.get(a.id) ?? 0);
          const bc =
            sc.length > 0
              ? sc.reduce((s, id) => s + (posInRank.get(id) ?? 0), 0) / sc.length
              : (orderMap.get(c.id) ?? 0);
          return Math.abs(ba - bc) > 0.01
            ? ba - bc
            : (orderMap.get(a.id) ?? 0) - (orderMap.get(c.id) ?? 0);
        });
      }
      syncPos();
    }
  }

  const orderedBuckets = reversed ? [...nonEmptyBuckets].reverse() : nonEmptyBuckets;

  // Measure each bucket's primary & cross extent (accounting for cascade rear cards!)
  const extraRight = (it: LayoutBoxItem) => (it.hasCascade ? CASCADE_PAD_X + 4 : 0);
  const extraTop = (it: LayoutBoxItem) => (it.hasCascade ? CASCADE_PAD_Y + 4 : 0);

  if (horizontal) {
    const colWidths = orderedBuckets.map((b) =>
      Math.max(...b.map((it) => it.width + extraRight(it)))
    );
    const colHeights = orderedBuckets.map((b) =>
      b.reduce((sum, it, idx) => sum + (idx > 0 ? itemGap : 0) + it.height + extraTop(it), 0)
    );
    const totalH = Math.max(...colHeights, 0);

    let cursorX = 0;
    orderedBuckets.forEach((b, cIdx) => {
      const colW = colWidths[cIdx];
      const colH = colHeights[cIdx];
      let cursorY = (totalH - colH) / 2;
      for (const it of b) {
        cursorY += extraTop(it);
        it.x = cursorX + (colW - extraRight(it) - it.width) / 2;
        it.y = cursorY;
        cursorY += it.height + itemGap;
      }
      cursorX += colW + (cIdx < orderedBuckets.length - 1 ? rankGap : 0);
    });

    return { width: cursorX, height: totalH };
  } else {
    const rowHeights = orderedBuckets.map((b) =>
      Math.max(...b.map((it) => it.height + extraTop(it)))
    );
    const rowWidths = orderedBuckets.map((b) =>
      b.reduce((sum, it, idx) => sum + (idx > 0 ? itemGap : 0) + it.width + extraRight(it), 0)
    );
    const totalW = Math.max(...rowWidths, 0);

    let cursorY = 0;
    orderedBuckets.forEach((b, rIdx) => {
      const rowH = rowHeights[rIdx];
      const rowW = rowWidths[rIdx];
      let cursorX = (totalW - rowW) / 2;
      for (const it of b) {
        const topPad = extraTop(it);
        it.x = cursorX;
        it.y = cursorY + topPad + (rowH - topPad - it.height) / 2;
        cursorX += it.width + extraRight(it) + itemGap;
      }
      cursorY += rowH + (rIdx < orderedBuckets.length - 1 ? rankGap : 0);
    });

    return { width: totalW, height: cursorY };
  }
}

/**
 * Partitions children into horizontal tiers whenever any child group specifies `tierBreak: true`.
 */
function partitionIntoTiers(items: LayoutBoxItem[]): LayoutBoxItem[][] {
  if (!items.some((it) => it.tierBreak)) return [items];
  const tiers: LayoutBoxItem[][] = [];
  let current: LayoutBoxItem[] = [];
  items.forEach((it, idx) => {
    if (it.tierBreak && idx === 0) {
      // First group with tierBreak=true forms the top tier, with dashed break below it
      tiers.push([it]);
    } else if (it.tierBreak && idx > 0) {
      if (current.length > 0) {
        tiers.push(current);
        current = [];
      }
      current.push(it);
    } else {
      current.push(it);
    }
  });
  if (current.length > 0) tiers.push(current);
  return tiers.filter((t) => t.length > 0);
}

function buildWireLegendItems(
  spec: DiagramSpec,
  edges: EdgeSpec[]
): Array<{
  label: string;
  style: 'solid' | 'dashed' | 'dotted';
  color: string;
  arrow: 'end' | 'both' | 'none';
}> {
  if (spec.wireLegend && spec.wireLegend.length > 0) {
    return spec.wireLegend.map((item: WireLegendItem) => ({
      label: item.label,
      style: item.style ?? 'solid',
      color: item.color ?? '#000000',
      arrow: item.arrow ?? 'end',
    }));
  }

  // Auto-derive concise wire legend ONLY when mixed edge styles or semantic wire colors exist
  if (edges.length < 3) return [];
  const seen = new Map<
    string,
    { label: string; style: 'solid' | 'dashed' | 'dotted'; color: string; arrow: 'end' | 'both' | 'none' }
  >();
  for (const e of edges) {
    const color = getWireColor(e.role);
    const style = e.style ?? 'solid';
    const arrow = e.arrow ?? 'end';
    const key = `${style}|${color}|${arrow}`;
    if (seen.has(key)) continue;

    let label = 'Data path';
    if (style === 'dashed' && arrow === 'both') label = 'Control-plane sync';
    else if (style === 'dashed') label = 'Control path';
    else if (style === 'dotted') label = 'Metadata / signal';
    else if (e.role && e.role !== 'neutral') {
      const roleLabels: Record<string, string> = {
        input: 'Input flow',
        encoder: 'Compute path',
        attention: 'Dispatch path',
        decoder: 'Execution path',
        memory: 'KV / memory bus',
        output: 'Output path',
        loss: 'Error / eviction',
        freeze: 'Static path',
        accent: 'Store / sync path',
      };
      label = roleLabels[e.role] ?? 'Signal path';
    }
    seen.set(key, { label, style, color, arrow });
  }

  if (seen.size < 2) return [];
  return [...seen.values()].slice(0, 5);
}

function layoutWireLegend(
  rawItems: Array<{
    label: string;
    style: 'solid' | 'dashed' | 'dotted';
    color: string;
    arrow: 'end' | 'both' | 'none';
  }>,
  canvasWidth: number,
  topY: number
): BlueprintWireLegendLayout | undefined {
  if (rawItems.length === 0) return undefined;
  const swatchW = 28;
  const gap = 18;
  const measured = rawItems.map((it) => {
    const lw = measureRichLine(it.label, 9.8, false, 'serif').width;
    return { ...it, swatchWidth: swatchW, totalWidth: swatchW + 6 + lw };
  });

  const maxRowW = Math.max(canvasWidth - 32, 340);
  const rows: Array<typeof measured> = [[]];
  let curW = 0;
  for (const m of measured) {
    if (rows[rows.length - 1].length > 0 && curW + gap + m.totalWidth > maxRowW) {
      rows.push([m]);
      curW = m.totalWidth;
    } else {
      rows[rows.length - 1].push(m);
      curW = rows[rows.length - 1].length === 1 ? m.totalWidth : curW + gap + m.totalWidth;
    }
  }

  const rowH = 18;
  const items: BlueprintWireLegendLayout['items'] = [];
  rows.forEach((row, rIdx) => {
    const rowW = row.reduce((s, it, idx) => s + (idx > 0 ? gap : 0) + it.totalWidth, 0);
    let cx = Math.max(16, (canvasWidth - rowW) / 2);
    const cy = topY + rIdx * rowH + rowH / 2;
    for (const it of row) {
      items.push({
        label: it.label,
        style: it.style,
        color: it.color,
        arrow: it.arrow,
        x: cx,
        y: cy,
        swatchWidth: it.swatchWidth,
        labelX: cx + it.swatchWidth + 6,
        totalWidth: it.totalWidth,
      });
      cx += it.totalWidth + gap;
    }
  });

  return {
    y: topY,
    height: rows.length * rowH + 14,
    items,
  };
}

// ---------------------------------------------------------------------------
// Geometry & Strict 90° Orthogonal Bus Routing Utilities
// ---------------------------------------------------------------------------

function rectsOverlap(a: Rect, b: Rect, margin = 0): boolean {
  return (
    a.x - margin < b.x + b.width &&
    a.x + a.width + margin > b.x &&
    a.y - margin < b.y + b.height &&
    a.y + a.height + margin > b.y
  );
}

function segmentIntersectsRect(a: Point, b: Point, r: Rect, margin = 2): boolean {
  const rx1 = r.x - margin;
  const ry1 = r.y - margin;
  const rx2 = r.x + r.width + margin;
  const ry2 = r.y + r.height + margin;

  const minX = Math.min(a.x, b.x);
  const maxX = Math.max(a.x, b.x);
  const minY = Math.min(a.y, b.y);
  const maxY = Math.max(a.y, b.y);

  if (maxX < rx1 || minX > rx2 || maxY < ry1 || minY > ry2) return false;

  // Strictly orthogonal segment fast check
  if (Math.abs(a.x - b.x) < 0.01) {
    return a.x >= rx1 && a.x <= rx2 && maxY >= ry1 && minY <= ry2;
  }
  if (Math.abs(a.y - b.y) < 0.01) {
    return a.y >= ry1 && a.y <= ry2 && maxX >= rx1 && minX <= rx2;
  }

  // General Liang-Barsky clip
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  let t0 = 0;
  let t1 = 1;
  const p = [-dx, dx, -dy, dy];
  const q = [a.x - rx1, rx2 - a.x, a.y - ry1, ry2 - a.y];
  for (let i = 0; i < 4; i++) {
    if (Math.abs(p[i]) < 1e-9) {
      if (q[i] < 0) return false;
    } else {
      const t = q[i] / p[i];
      if (p[i] < 0) {
        if (t > t1) return false;
        if (t > t0) t0 = t;
      } else {
        if (t < t0) return false;
        if (t < t1) t1 = t;
      }
    }
  }
  return t0 <= t1;
}

function polylineHitsAnyRect(pts: Point[], obstacles: Rect[], margin = 3): boolean {
  for (let i = 0; i < pts.length - 1; i++) {
    for (const r of obstacles) {
      if (segmentIntersectsRect(pts[i], pts[i + 1], r, margin)) {
        return true;
      }
    }
  }
  return false;
}

function pointInsideAnyRect(pt: Point, obstacles: Rect[], margin = 2): boolean {
  for (const r of obstacles) {
    if (
      pt.x >= r.x - margin &&
      pt.x <= r.x + r.width + margin &&
      pt.y >= r.y - margin &&
      pt.y <= r.y + r.height + margin
    ) {
      return true;
    }
  }
  return false;
}

function simplifyOrthogonal(pts: Point[]): Point[] {
  const dedup: Point[] = [];
  for (const pt of pts) {
    const prev = dedup[dedup.length - 1];
    if (!prev || Math.hypot(pt.x - prev.x, pt.y - prev.y) > 0.5) {
      dedup.push({ x: pt.x, y: pt.y });
    }
  }
  if (dedup.length <= 2) return dedup;
  const out: Point[] = [dedup[0]];
  for (let i = 1; i < dedup.length - 1; i++) {
    const a = out[out.length - 1];
    const b = dedup[i];
    const c = dedup[i + 1];
    const sameX = Math.abs(a.x - b.x) < 0.5 && Math.abs(b.x - c.x) < 0.5;
    const sameY = Math.abs(a.y - b.y) < 0.5 && Math.abs(b.y - c.y) < 0.5;
    if (!sameX && !sameY) out.push(b);
  }
  out.push(dedup[dedup.length - 1]);
  return out;
}

function sideNormal(side: Side): Point {
  if (side === 'right') return { x: 1, y: 0 };
  if (side === 'left') return { x: -1, y: 0 };
  if (side === 'bottom') return { x: 0, y: 1 };
  return { x: 0, y: -1 };
}

function chooseSides(
  from: Rect,
  to: Rect,
  edge: EdgeSpec,
  dir: LayoutDirection
): { fromSide: Side; toSide: Side } {
  const fcx = from.x + from.width / 2;
  const fcy = from.y + from.height / 2;
  const tcx = to.x + to.width / 2;
  const tcy = to.y + to.height / 2;
  const dx = tcx - fcx;
  const dy = tcy - fcy;

  let fromSide: Side = 'right';
  let toSide: Side = 'left';

  // Check clear horizontal vs vertical separation
  const horizGap = Math.max(to.x - (from.x + from.width), from.x - (to.x + to.width));
  const vertGap = Math.max(to.y - (from.y + from.height), from.y - (to.y + to.height));

  if (horizGap >= 4 && (vertGap < 4 || Math.abs(dx) >= Math.abs(dy) * 0.85)) {
    if (dx >= 0) {
      fromSide = 'right';
      toSide = 'left';
    } else {
      fromSide = 'left';
      toSide = 'right';
    }
  } else if (vertGap >= 4) {
    if (dy >= 0) {
      fromSide = 'bottom';
      toSide = 'top';
    } else {
      fromSide = 'top';
      toSide = 'bottom';
    }
  } else if (dir === 'TB' || dir === 'BT') {
    fromSide = dy >= 0 ? 'bottom' : 'top';
    toSide = dy >= 0 ? 'top' : 'bottom';
  } else {
    fromSide = dx >= 0 ? 'right' : 'left';
    toSide = dx >= 0 ? 'left' : 'right';
  }

  if (edge.fromSide && edge.fromSide !== 'auto') fromSide = edge.fromSide;
  if (edge.toSide && edge.toSide !== 'auto') toSide = edge.toSide;
  return { fromSide, toSide };
}

function buildCanonicalOrthogonal(
  start: Point,
  end: Point,
  fromSide: Side,
  toSide: Side,
  p1: Point,
  p2: Point,
  laneShift: number
): Point[][] {
  const candidates: Point[][] = [];
  const fH = fromSide === 'left' || fromSide === 'right';
  const tH = toSide === 'left' || toSide === 'right';

  if (fH && tH) {
    const forward =
      (fromSide === 'right' && toSide === 'left' && p1.x <= p2.x) ||
      (fromSide === 'left' && toSide === 'right' && p1.x >= p2.x);
    if (forward) {
      if (Math.abs(start.y - end.y) < 1.5) {
        candidates.push([start, end]);
      } else {
        const midX = (p1.x + p2.x) / 2 + laneShift;
        const clampedMidX =
          fromSide === 'right'
            ? Math.max(p1.x, Math.min(p2.x, midX))
            : Math.min(p1.x, Math.max(p2.x, midX));
        candidates.push(
          simplifyOrthogonal([start, { x: clampedMidX, y: start.y }, { x: clampedMidX, y: end.y }, end])
        );
        candidates.push(
          simplifyOrthogonal([start, { x: p1.x, y: start.y }, { x: p1.x, y: end.y }, end])
        );
        candidates.push(
          simplifyOrthogonal([start, { x: p2.x, y: start.y }, { x: p2.x, y: end.y }, end])
        );
      }
    } else {
      const midY = (start.y + end.y) / 2 + laneShift;
      candidates.push(
        simplifyOrthogonal([start, p1, { x: p1.x, y: midY }, { x: p2.x, y: midY }, p2, end])
      );
    }
  } else if (!fH && !tH) {
    const forward =
      (fromSide === 'bottom' && toSide === 'top' && p1.y <= p2.y) ||
      (fromSide === 'top' && toSide === 'bottom' && p1.y >= p2.y);
    if (forward) {
      if (Math.abs(start.x - end.x) < 1.5) {
        candidates.push([start, end]);
      } else {
        const midY = (p1.y + p2.y) / 2 + laneShift;
        const clampedMidY =
          fromSide === 'bottom'
            ? Math.max(p1.y, Math.min(p2.y, midY))
            : Math.min(p1.y, Math.max(p2.y, midY));
        candidates.push(
          simplifyOrthogonal([start, { x: start.x, y: clampedMidY }, { x: end.x, y: clampedMidY }, end])
        );
        candidates.push(
          simplifyOrthogonal([start, { x: start.x, y: p1.y }, { x: end.x, y: p1.y }, end])
        );
        candidates.push(
          simplifyOrthogonal([start, { x: start.x, y: p2.y }, { x: end.x, y: p2.y }, end])
        );
      }
    } else {
      const midX = (start.x + end.x) / 2 + laneShift;
      candidates.push(
        simplifyOrthogonal([start, p1, { x: midX, y: p1.y }, { x: midX, y: p2.y }, p2, end])
      );
    }
  } else if (fH) {
    // Horizontal exit, vertical entry: clean L-bend if facing
    const corner: Point = { x: end.x, y: start.y };
    if (
      (fromSide === 'right' && end.x >= p1.x) ||
      (fromSide === 'left' && end.x <= p1.x)
    ) {
      if (
        (toSide === 'top' && start.y <= p2.y) ||
        (toSide === 'bottom' && start.y >= p2.y)
      ) {
        candidates.push(simplifyOrthogonal([start, corner, end]));
      }
    }
    candidates.push(
      simplifyOrthogonal([start, p1, { x: p1.x, y: p2.y }, p2, end])
    );
  } else {
    // Vertical exit, horizontal entry
    const corner: Point = { x: start.x, y: end.y };
    if (
      (fromSide === 'bottom' && end.y >= p1.y) ||
      (fromSide === 'top' && end.y <= p1.y)
    ) {
      if (
        (toSide === 'left' && start.x <= p2.x) ||
        (toSide === 'right' && start.x >= p2.x)
      ) {
        candidates.push(simplifyOrthogonal([start, corner, end]));
      }
    }
    candidates.push(
      simplifyOrthogonal([start, p1, { x: p2.x, y: p1.y }, p2, end])
    );
  }

  return candidates;
}

/**
 * Guaranteed obstacle-free A* Manhattan router over an orthogonal visibility grid
 * built from node corridors and safe outer perimeter rails.
 */
function routeOrthogonalAStar(
  start: Point,
  end: Point,
  p1: Point,
  p2: Point,
  obstacles: Rect[],
  allBounds: Rect,
  laneOffset: number
): Point[] {
  const margin = 8;
  const hitMargin = 4;

  const rawX: number[] = [
    p1.x,
    p2.x,
    allBounds.x - 22 - laneOffset,
    allBounds.x + allBounds.width + 22 + laneOffset,
  ];
  const rawY: number[] = [
    p1.y,
    p2.y,
    allBounds.y - 22 - laneOffset,
    allBounds.y + allBounds.height + 22 + laneOffset,
  ];

  for (const r of obstacles) {
    rawX.push(r.x - margin, r.x + r.width + margin);
    rawY.push(r.y - margin, r.y + r.height + margin);
  }

  // Add corridor midlines between sorted obstacle edges for centered bus routing
  const sortedXEdges = [...new Set(obstacles.flatMap((r) => [r.x, r.x + r.width]))].sort(
    (a, b) => a - b
  );
  for (let i = 0; i < sortedXEdges.length - 1; i++) {
    if (sortedXEdges[i + 1] - sortedXEdges[i] >= 14) {
      rawX.push((sortedXEdges[i] + sortedXEdges[i + 1]) / 2);
    }
  }
  const sortedYEdges = [...new Set(obstacles.flatMap((r) => [r.y, r.y + r.height]))].sort(
    (a, b) => a - b
  );
  for (let i = 0; i < sortedYEdges.length - 1; i++) {
    if (sortedYEdges[i + 1] - sortedYEdges[i] >= 14) {
      rawY.push((sortedYEdges[i] + sortedYEdges[i + 1]) / 2);
    }
  }

  const dedupCoords = (arr: number[], keepA: number, keepB: number) => {
    const sorted = [...arr].sort((a, b) => a - b);
    const out: number[] = [];
    for (const v of sorted) {
      if (out.length === 0 || Math.abs(v - out[out.length - 1]) > 2) {
        out.push(v);
      }
    }
    // Guarantee exact keepA and keepB presence
    for (const kv of [keepA, keepB]) {
      if (!out.some((x) => Math.abs(x - kv) < 0.05)) {
        out.push(kv);
      }
    }
    out.sort((a, b) => a - b);
    return out;
  };

  const xs = dedupCoords(rawX, p1.x, p2.x);
  const ys = dedupCoords(rawY, p1.y, p2.y);

  const findIdx = (arr: number[], val: number) => {
    let best = 0;
    let bestD = Infinity;
    for (let i = 0; i < arr.length; i++) {
      const d = Math.abs(arr[i] - val);
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    }
    return best;
  };

  const sx = findIdx(xs, p1.x);
  const sy = findIdx(ys, p1.y);
  const gx = findIdx(xs, p2.x);
  const gy = findIdx(ys, p2.y);

  const nx = xs.length;
  const ny = ys.length;
  // State = (ix, iy, dir): dir 0 = none/start, 1 = horiz, 2 = vert
  const encode = (ix: number, iy: number, d: number) => ((iy * nx + ix) * 3) + d;
  const gScore = new Map<number, number>();
  const parent = new Map<number, number>();
  const closed = new Set<number>();

  interface HeapItem {
    key: number;
    ix: number;
    iy: number;
    d: number;
    f: number;
    g: number;
  }

  const startKey = encode(sx, sy, 0);
  gScore.set(startKey, 0);
  const open: HeapItem[] = [
    {
      key: startKey,
      ix: sx,
      iy: sy,
      d: 0,
      g: 0,
      f: Math.abs(xs[sx] - xs[gx]) + Math.abs(ys[sy] - ys[gy]),
    },
  ];

  const bendPenalty = 36;
  let goalKey = -1;
  let expansions = 0;
  const maxExpansions = 6000;

  while (open.length > 0 && expansions < maxExpansions) {
    // Pop lowest f
    let bestIdx = 0;
    for (let i = 1; i < open.length; i++) {
      if (open[i].f < open[bestIdx].f) bestIdx = i;
    }
    const cur = open.splice(bestIdx, 1)[0];
    if (closed.has(cur.key)) continue;
    closed.add(cur.key);
    expansions++;

    if (cur.ix === gx && cur.iy === gy) {
      goalKey = cur.key;
      break;
    }

    const curPt: Point = { x: xs[cur.ix], y: ys[cur.iy] };
    const neighbors: Array<{ ix: number; iy: number; d: number }> = [];
    if (cur.ix > 0) neighbors.push({ ix: cur.ix - 1, iy: cur.iy, d: 1 });
    if (cur.ix + 1 < nx) neighbors.push({ ix: cur.ix + 1, iy: cur.iy, d: 1 });
    if (cur.iy > 0) neighbors.push({ ix: cur.ix, iy: cur.iy - 1, d: 2 });
    if (cur.iy + 1 < ny) neighbors.push({ ix: cur.ix, iy: cur.iy + 1, d: 2 });

    for (const nb of neighbors) {
      const nbPt: Point = { x: xs[nb.ix], y: ys[nb.iy] };
      // Allow moving out of p1 or into p2 even if stub was tight, otherwise require clear segment
      const isGoal = nb.ix === gx && nb.iy === gy;
      const isStart = cur.ix === sx && cur.iy === sy;
      if (!isStart && !isGoal && pointInsideAnyRect(nbPt, obstacles, hitMargin)) {
        continue;
      }
      if (
        obstacles.some((r) => segmentIntersectsRect(curPt, nbPt, r, hitMargin))
      ) {
        continue;
      }

      const stepDist = Math.abs(nbPt.x - curPt.x) + Math.abs(nbPt.y - curPt.y);
      const turnCost = cur.d !== 0 && cur.d !== nb.d ? bendPenalty : 0;
      const tentativeG = cur.g + stepDist + turnCost;
      const nbKey = encode(nb.ix, nb.iy, nb.d);

      if (tentativeG < (gScore.get(nbKey) ?? Infinity)) {
        gScore.set(nbKey, tentativeG);
        parent.set(nbKey, cur.key);
        const h = Math.abs(nbPt.x - xs[gx]) + Math.abs(nbPt.y - ys[gy]);
        open.push({
          key: nbKey,
          ix: nb.ix,
          iy: nb.iy,
          d: nb.d,
          g: tentativeG,
          f: tentativeG + h,
        });
      }
    }
  }

  if (goalKey !== -1) {
    const rev: Point[] = [];
    let k: number | undefined = goalKey;
    while (k !== undefined) {
      const cell = Math.floor(k / 3);
      const ix = cell % nx;
      const iy = Math.floor(cell / nx);
      rev.push({ x: xs[ix], y: ys[iy] });
      k = parent.get(k);
    }
    rev.reverse();
    return simplifyOrthogonal([start, ...rev, end]);
  }

  // Ultimate perimeter guarantee (top rail around all obstacles)
  const safeTopY = allBounds.y - 24 - laneOffset;
  return simplifyOrthogonal([
    start,
    p1,
    { x: p1.x, y: safeTopY },
    { x: p2.x, y: safeTopY },
    p2,
    end,
  ]);
}

function makeEndpointCore(node: PositionedNode): Rect {
  const inset = Math.min(4, node.width * 0.15, node.height * 0.15);
  return {
    x: node.x + inset,
    y: node.y + inset,
    width: Math.max(1, node.width - inset * 2),
    height: Math.max(1, node.height - inset * 2),
  };
}

function computeSafeStub(
  port: Point,
  side: Side,
  obstacles: Rect[],
  desired = 14
): Point {
  const n = sideNormal(side);
  for (const dist of [desired, 10, 7, 5]) {
    const cand = { x: port.x + n.x * dist, y: port.y + n.y * dist };
    if (
      !pointInsideAnyRect(cand, obstacles, 3) &&
      !obstacles.some((r) => segmentIntersectsRect(port, cand, r, 2))
    ) {
      return cand;
    }
  }
  return { x: port.x + n.x * 6, y: port.y + n.y * 6 };
}

function measureEdgeLabelBox(label: string): { width: number; height: number } {
  const kind = isTensorShape(label) ? 'mono' : 'serif';
  const m = measureRichLine(label, EDGE_LABEL_FONT, false, kind);
  return {
    width: Math.ceil(m.width + 10),
    height: Math.ceil(Math.max(15, m.height + 4)),
  };
}

/**
 * Dedicated Containment-First Nested Grid & Bus Layout Engine for `systems-blueprint`.
 */
export async function layoutSystemsBlueprint(rawSpec: DiagramSpec): Promise<DiagramLayout> {
  const { spec, audit } = normalizeSystemsBlueprintSpec(rawSpec);
  if (spec.plot) {
    const plotLayout = layoutSystemsPlot(spec);
    return { ...plotLayout, styleAudit: audit };
  }

  const nodeMetrics: Record<string, BlueprintNodeMetric> = {};
  const nodeDims = new Map<string, { width: number; height: number }>();
  for (const n of spec.nodes) {
    const measured = measureBlueprintNode(n);
    nodeMetrics[n.id] = measured.metric;
    nodeDims.set(n.id, { width: measured.width, height: measured.height });
  }

  const groupMapSpec = new Map<string, GroupSpec>(spec.groups.map((g) => [g.id, g]));
  const nodeOrderMap = new Map<string, number>(spec.nodes.map((n, i) => [n.id, i]));
  const groupOrderMap = new Map<string, number>(spec.groups.map((g, i) => [g.id, i]));

  // Build parent -> child links (guard against parent cycles)
  const validParentOfGroup = new Map<string, string | undefined>();
  for (const g of spec.groups) {
    const visited = new Set<string>([g.id]);
    let curr = g.parent;
    let valid = Boolean(curr && groupMapSpec.has(curr));
    while (curr && groupMapSpec.has(curr)) {
      if (visited.has(curr)) {
        valid = false;
        break;
      }
      visited.add(curr);
      curr = groupMapSpec.get(curr)!.parent;
    }
    validParentOfGroup.set(g.id, valid ? g.parent : undefined);
  }

  const depthOfGroup = (gid: string): number => {
    let d = 0;
    let curr = validParentOfGroup.get(gid);
    while (curr) {
      d++;
      curr = validParentOfGroup.get(curr);
    }
    return d;
  };

  // Map every entity (node or group) to its chain of ancestor groups [self/group, parent, ...]
  const ancestorChain = (id: string): string[] => {
    const chain: string[] = [];
    const node = spec.nodes.find((n) => n.id === id);
    if (node) {
      chain.push(node.id);
      let g = node.group && groupMapSpec.has(node.group) ? node.group : undefined;
      while (g) {
        chain.push(g);
        g = validParentOfGroup.get(g);
      }
    } else if (groupMapSpec.has(id)) {
      let g: string | undefined = id;
      while (g) {
        chain.push(g);
        g = validParentOfGroup.get(g);
      }
    }
    return chain;
  };

  // Identify pure `spanNodes` cross-node pool overlay groups (Mooncake FAST'25 Fig. 1)
  // Exclude them from the primary containment tree so they never distort physical server enclosures.
  const directMemberCount = new Map<string, number>();
  for (const n of spec.nodes) {
    if (n.group) {
      directMemberCount.set(n.group, (directMemberCount.get(n.group) ?? 0) + 1);
    }
  }
  for (const g of spec.groups) {
    if (g.parent) {
      directMemberCount.set(g.parent, (directMemberCount.get(g.parent) ?? 0) + 1);
    }
  }
  const overlayPoolGroupIds = new Set<string>();
  const overlayPoolSpecs: GroupSpec[] = [];
  const spannedNodeIds = new Set<string>();
  for (const g of spec.groups) {
    if (g.spanNodes && g.spanNodes.length > 0 && (directMemberCount.get(g.id) ?? 0) === 0) {
      overlayPoolGroupIds.add(g.id);
      overlayPoolSpecs.push(g);
      for (const nid of g.spanNodes) spannedNodeIds.add(nid);
    }
  }

  const childGroupsOf = new Map<string | null, GroupSpec[]>();
  const childNodesOf = new Map<string | null, NodeSpec[]>();
  childGroupsOf.set(null, []);
  childNodesOf.set(null, []);
  for (const g of spec.groups) {
    if (overlayPoolGroupIds.has(g.id)) continue;
    childGroupsOf.set(g.id, []);
    childNodesOf.set(g.id, []);
  }
  for (const g of spec.groups) {
    if (overlayPoolGroupIds.has(g.id)) continue;
    const p = validParentOfGroup.get(g.id) ?? null;
    const targetParent = p && !overlayPoolGroupIds.has(p) ? p : null;
    childGroupsOf.get(targetParent)!.push(g);
  }
  for (const n of spec.nodes) {
    const p =
      n.group && groupMapSpec.has(n.group) && !overlayPoolGroupIds.has(n.group)
        ? n.group
        : null;
    childNodesOf.get(p)!.push(n);
  }

  const liftEdgesForChildren = (
    childIds: Set<string>
  ): Array<{ from: string; to: string; labelWidth: number }> => {
    const lifted: Array<{ from: string; to: string; labelWidth: number }> = [];
    for (const e of spec.edges) {
      const fc = ancestorChain(e.from);
      const tc = ancestorChain(e.to);
      const fChild = fc.find((id) => childIds.has(id));
      const tChild = tc.find((id) => childIds.has(id));
      if (fChild && tChild && fChild !== tChild) {
        const lw = e.label ? measureEdgeLabelBox(e.label).width : 0;
        lifted.push({ from: fChild, to: tChild, labelWidth: lw });
      }
    }
    return lifted;
  };

  // Recursive bottom-up container layout
  const layoutContainer = (
    groupId: string | null,
    parentDir: LayoutDirection
  ): {
    width: number;
    height: number;
    placedNodes: Array<{ spec: NodeSpec; x: number; y: number; width: number; height: number }>;
    placedGroups: Array<{
      spec: GroupSpec;
      x: number;
      y: number;
      width: number;
      height: number;
      depth: number;
    }>;
    tierBreaks: BlueprintTierBreak[];
  } => {
    const isRoot = groupId === null;
    const gSpec = groupId ? groupMapSpec.get(groupId)! : null;
    const directGroups = childGroupsOf.get(groupId) ?? [];
    const directNodes = childNodesOf.get(groupId) ?? [];

    // Choose internal flow direction
    let dir: LayoutDirection = parentDir;
    if (gSpec?.direction) {
      dir = gSpec.direction;
    } else if (gSpec?.variant === 'stack' || gSpec?.variant === 'column') {
      dir = 'TB';
    } else if (gSpec?.variant === 'slab' || gSpec?.variant === 'pool') {
      dir = 'LR';
    } else if (!isRoot) {
      const childIdSet = new Set<string>([
        ...directGroups.map((g) => g.id),
        ...directNodes.map((n) => n.id),
      ]);
      const internalEdges = liftEdgesForChildren(childIdSet);
      const hasStrata = directNodes.some((n) => n.kind === 'strata');
      const hasEllipsis = directNodes.some((n) => n.kind === 'ellipsis');
      if (internalEdges.length > 0) {
        dir = parentDir;
      } else if (directGroups.length === 0 && directNodes.length >= 2 && directNodes.length <= 4 && !hasStrata && !hasEllipsis) {
        // Side-by-side internal sub-modules (vLLM Worker 0: Cache Engine | Model Shard 0)
        dir = 'LR';
      } else if (hasStrata || hasEllipsis) {
        dir = 'TB';
      } else {
        dir = parentDir;
      }
    }

    // Recursively build LayoutBoxItem for each direct child
    const items: LayoutBoxItem[] = [];
    for (const cg of directGroups) {
      const sub = layoutContainer(cg.id, dir);
      items.push({
        id: cg.id,
        kind: 'group',
        order: groupOrderMap.get(cg.id) ?? 0,
        width: sub.width,
        height: sub.height,
        isEllipsis: false,
        isStrata: false,
        hasCascade: Boolean(cg.cascade),
        tierBreak: Boolean(cg.tierBreak),
        x: 0,
        y: 0,
        placedNodes: sub.placedNodes,
        placedGroups: sub.placedGroups,
        internalTierBreaks: sub.tierBreaks,
      });
    }
    for (const cn of directNodes) {
      const dim = nodeDims.get(cn.id)!;
      items.push({
        id: cn.id,
        kind: 'node',
        order: (nodeOrderMap.get(cn.id) ?? 0) + 0.5, // slight offset if mixed with groups
        width: dim.width,
        height: dim.height,
        isEllipsis: cn.kind === 'ellipsis',
        isStrata: cn.kind === 'strata',
        hasCascade: Boolean(cn.cascade),
        tierBreak: false,
        x: 0,
        y: 0,
        placedNodes: [{ spec: cn, x: 0, y: 0, width: dim.width, height: dim.height }],
        placedGroups: [],
        internalTierBreaks: [],
      });
    }

    // Preserve interleaved spec ordering (groups appear where declared or before nodes)
    items.sort((a, b) => a.order - b.order);

    const childIds = new Set(items.map((it) => it.id));
    // When a vertical column/stack enclosure contains nodes spanned by cross-node pool overlays,
    // preserve author tier ordering (e.g. GPU tier above DRAM tier) even if an upward dataflow edge exists.
    const preservePoolTierOrder =
      !isRoot &&
      (dir === 'TB' || dir === 'BT') &&
      overlayPoolSpecs.length > 0 &&
      directNodes.some((n) => spannedNodeIds.has(n.id));
    const inducedEdges = preservePoolTierOrder ? [] : liftEdgesForChildren(childIds);

    const maxInternalLabelW = inducedEdges.reduce((m, e) => Math.max(m, e.labelWidth), 0);
    const labelCorridorNeed = maxInternalLabelW > 0 ? Math.min(92, maxInternalLabelW + 22) : 0;

    const rankGap = isRoot
      ? Math.max(54, spec.spacing?.layer ?? 60, labelCorridorNeed)
      : Math.max(30, Math.round((spec.spacing?.layer ?? 46) * 0.72), labelCorridorNeed);
    const itemGap = isRoot
      ? Math.max(24, spec.spacing?.node ?? 28)
      : Math.max(16, Math.round((spec.spacing?.node ?? 24) * 0.72));

    // Partition by `tierBreak: true` if present
    const tiers = partitionIntoTiers(items);
    const tierGap = 46;
    const tierMetrics: Array<{ width: number; height: number; items: LayoutBoxItem[] }> = [];

    for (const tier of tiers) {
      const m = layoutTierItems(tier, inducedEdges, dir, rankGap, itemGap, isRoot);
      tierMetrics.push({ width: m.width, height: m.height, items: tier });
    }

    const contentW = Math.max(0, ...tierMetrics.map((t) => t.width));
    const contentH = tierMetrics.reduce(
      (sum, t, idx) => sum + (idx > 0 ? tierGap : 0) + t.height,
      0
    );

    const pad = gSpec ? Math.max(14, gSpec.padding ?? 16) : 0;
    const topHeaderSpace = gSpec ? SYS_GROUP_HEADER_HEIGHT + 10 : 0;
    const minTitleW = gSpec
      ? Math.ceil(measureRichLine(groupHeaderTitle(gSpec), GROUP_TITLE_FONT, true, 'serif').width + 28)
      : 0;
    const innerPadX = gSpec ? pad : 0;
    const innerPadBottom = gSpec ? pad : 0;

    const containerW = Math.max(contentW + innerPadX * 2, minTitleW, gSpec ? 110 : 0);
    const containerH = Math.max(
      contentH + topHeaderSpace + innerPadBottom,
      gSpec ? SYS_GROUP_HEADER_HEIGHT + 36 : 0
    );

    // Position tiers vertically, horizontally centered inside containerW
    const placedNodes: Array<{ spec: NodeSpec; x: number; y: number; width: number; height: number }> = [];
    const placedGroups: Array<{
      spec: GroupSpec;
      x: number;
      y: number;
      width: number;
      height: number;
      depth: number;
    }> = [];
    const tierBreaks: BlueprintTierBreak[] = [];

    let cursorY = topHeaderSpace;
    tierMetrics.forEach((tm, tIdx) => {
      if (tIdx > 0) {
        const breakY = cursorY - tierGap / 2;
        tierBreaks.push({
          y: breakY,
          x1: innerPadX,
          x2: containerW - innerPadX,
        });
      }
      const offsetX = innerPadX + (containerW - innerPadX * 2 - tm.width) / 2;
      for (const it of tm.items) {
        const ix = offsetX + it.x;
        const iy = cursorY + it.y;
        for (const pn of it.placedNodes) {
          placedNodes.push({
            spec: pn.spec,
            x: ix + pn.x,
            y: iy + pn.y,
            width: pn.width,
            height: pn.height,
          });
        }
        for (const pg of it.placedGroups) {
          placedGroups.push({
            spec: pg.spec,
            x: ix + pg.x,
            y: iy + pg.y,
            width: pg.width,
            height: pg.height,
            depth: pg.depth,
          });
        }
        for (const tb of it.internalTierBreaks) {
          tierBreaks.push({
            y: iy + tb.y,
            x1: ix + tb.x1,
            x2: ix + tb.x2,
          });
        }
      }
      cursorY += tm.height + tierGap;
    });

    if (gSpec) {
      placedGroups.push({
        spec: gSpec,
        x: 0,
        y: 0,
        width: containerW,
        height: containerH,
        depth: depthOfGroup(gSpec.id),
      });
    }

    return {
      width: containerW,
      height: containerH,
      placedNodes,
      placedGroups,
      tierBreaks,
    };
  };

  const rootLayout = layoutContainer(null, spec.direction);

  // Honor explicit manual `pos: [x, y]` if specified on any node
  const hasManual = spec.nodes.some((n) => Boolean(n.pos));
  if (hasManual) {
    for (const pn of rootLayout.placedNodes) {
      if (pn.spec.pos) {
        pn.x = pn.spec.pos[0];
        pn.y = pn.spec.pos[1];
      }
    }
  }

  // Compute document header (title + subtitle) & wire-semantics legend strip
  const canvasPad = Math.max(20, spec.padding ?? 28);
  const titleM = spec.title ? measureRichLine(spec.title, 14.5, true, 'serif') : null;
  const subM = spec.subtitle ? measureRichLine(spec.subtitle, 10.5, false, 'serif') : null;
  let headerHeight = 0;
  if (titleM) headerHeight += titleM.height + 4;
  if (subM) headerHeight += subM.height + 4;
  if (headerHeight > 0) headerHeight += 10;

  const rawLegendItems = buildWireLegendItems(spec, spec.edges);
  const estWidth = Math.max(
    rootLayout.width + canvasPad * 2 + 24,
    (titleM?.width ?? 0) + canvasPad * 2,
    rawLegendItems.length > 0 ? Math.min(920, rawLegendItems.length * 145) : 0
  );
  const wireLegend = layoutWireLegend(rawLegendItems, estWidth, canvasPad + headerHeight);
  const legendReserve = wireLegend ? wireLegend.height + 6 : 0;

  // Normalize coordinates so minX/minY sit cleanly inside canvas padding
  let minContentX = Infinity;
  let minContentY = Infinity;
  let maxContentX = -Infinity;
  let maxContentY = -Infinity;

  for (const n of rootLayout.placedNodes) {
    minContentX = Math.min(minContentX, n.x);
    minContentY = Math.min(minContentY, n.y - (n.spec.cascade ? CASCADE_PAD_Y : 0));
    maxContentX = Math.max(maxContentX, n.x + n.width + (n.spec.cascade ? CASCADE_PAD_X : 0));
    maxContentY = Math.max(maxContentY, n.y + n.height);
  }
  for (const g of rootLayout.placedGroups) {
    minContentX = Math.min(minContentX, g.x);
    minContentY = Math.min(minContentY, g.y - (g.spec.cascade ? CASCADE_PAD_Y : 0));
    maxContentX = Math.max(maxContentX, g.x + g.width + (g.spec.cascade ? CASCADE_PAD_X : 0));
    maxContentY = Math.max(maxContentY, g.y + g.height);
  }
  if (!Number.isFinite(minContentX)) {
    minContentX = 0;
    minContentY = 0;
    maxContentX = 200;
    maxContentY = 100;
  }

  const contentSpanW = Math.max(100, maxContentX - minContentX);
  const contentSpanH = Math.max(60, maxContentY - minContentY);
  let width = Math.max(estWidth, contentSpanW + canvasPad * 2);
  let height = canvasPad + headerHeight + legendReserve + contentSpanH + canvasPad;

  const shiftX = (width - contentSpanW) / 2 - minContentX;
  const shiftY = canvasPad + headerHeight + legendReserve - minContentY;

  const nodes: PositionedNode[] = rootLayout.placedNodes.map((n) => ({
    spec: n.spec,
    x: n.x + shiftX,
    y: n.y + shiftY,
    width: n.width,
    height: n.height,
    isManual: Boolean(n.spec.pos),
  }));

  // Sort groups outer-to-inner (depth ascending)
  const groups: PositionedGroup[] = [...rootLayout.placedGroups]
    .sort((a, b) => a.depth - b.depth)
    .map((g) => ({
      spec: g.spec,
      x: g.x + shiftX,
      y: g.y + shiftY,
      width: g.width,
      height: g.height,
      depth: g.depth,
    }));

  const tierBreaks: BlueprintTierBreak[] = rootLayout.tierBreaks.map((tb) => ({
    y: tb.y + shiftY,
    x1: Math.max(canvasPad * 0.6, tb.x1 + shiftX),
    x2: Math.min(width - canvasPad * 0.6, tb.x2 + shiftX),
  }));

  const nodeMap = new Map<string, PositionedNode>(nodes.map((n) => [n.spec.id, n]));
  const groupMap = new Map<string, PositionedGroup>(groups.map((g) => [g.spec.id, g]));

  // Align sibling physical enclosures that participate in cross-node pool overlays
  // so horizontal dash-dot pool slices cut across aligned node tiers cleanly.
  if (overlayPoolSpecs.length > 0) {
    const spannedParentIds = new Set<string>();
    for (const pg of overlayPoolSpecs) {
      for (const nid of pg.spanNodes ?? []) {
        const pn = nodeMap.get(nid);
        if (pn?.spec.group && groupMap.has(pn.spec.group)) {
          spannedParentIds.add(pn.spec.group);
        }
      }
    }
    const participatingGroups = [...spannedParentIds]
      .map((gid) => groupMap.get(gid)!)
      .filter((g) => g.depth === 0);

    if (participatingGroups.length >= 2) {
      // Group participating top-level enclosures that share the same horizontal band
      const minY = Math.min(...participatingGroups.map((g) => g.y));
      const maxBottom = Math.max(...participatingGroups.map((g) => g.y + g.height));
      const sameRow = participatingGroups.every(
        (g) => g.y < maxBottom && g.y + g.height > minY && Math.abs(g.y - minY) <= 80
      );
      if (sameRow) {
        const isDescendantGroup = (gid: string | undefined, ancId: string): boolean => {
          let curr = gid;
          while (curr) {
            if (curr === ancId) return true;
            curr = validParentOfGroup.get(curr);
          }
          return false;
        };
        for (const g of participatingGroups) {
          const dy = minY - g.y;
          if (Math.abs(dy) > 0.5) {
            g.y += dy;
            for (const cg of groups) {
              if (cg.spec.id !== g.spec.id && isDescendantGroup(cg.spec.parent, g.spec.id)) {
                cg.y += dy;
              }
            }
            for (const n of nodes) {
              if (isDescendantGroup(n.spec.group, g.spec.id)) {
                n.y += dy;
              }
            }
          }
        }
      }
    }
  }

  // Compute cross-node dash-dot pool slicing frames (Mooncake FAST'25 Fig. 1)
  const poolOverlays: BlueprintPoolOverlay[] = [];
  const poolNodeVerticalBounds = new Map<string, { minY: number; maxY: number }>();
  for (const pg of overlayPoolSpecs) {
    const spanned = (pg.spanNodes ?? [])
      .map((id) => nodeMap.get(id))
      .filter((n): n is PositionedNode => Boolean(n));
    if (spanned.length === 0) continue;

    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    let leftMostNode = spanned[0];
    let rightMostNode = spanned[0];

    for (const n of spanned) {
      if (n.x < minX) {
        minX = n.x;
        leftMostNode = n;
      }
      if (n.x + n.width > maxX) {
        maxX = n.x + n.width;
        rightMostNode = n;
      }
      if (n.y < minY) minY = n.y;
      if (n.y + n.height > maxY) maxY = n.y + n.height;
    }

    // Pad 12px horizontally (extending slightly beyond outer server walls like Mooncake Fig. 1)
    // and 8px vertically.
    let frameLeft = minX - 12;
    let frameRight = maxX + 12;
    const leftParent = leftMostNode.spec.group ? groupMap.get(leftMostNode.spec.group) : undefined;
    if (leftParent && leftParent.x < minX && minX - leftParent.x <= 42) {
      frameLeft = Math.min(frameLeft, leftParent.x - 8);
    }
    const rightParent = rightMostNode.spec.group ? groupMap.get(rightMostNode.spec.group) : undefined;
    if (
      rightParent &&
      rightParent.x + rightParent.width > maxX &&
      rightParent.x + rightParent.width - maxX <= 42
    ) {
      frameRight = Math.max(frameRight, rightParent.x + rightParent.width + 8);
    }

    const frameTop = minY - 8;
    const frameBottom = maxY + 8;

    poolNodeVerticalBounds.set(pg.id, { minY, maxY });
    poolOverlays.push({
      id: pg.id,
      label: groupHeaderTitle(pg),
      role: pg.role ?? 'neutral',
      color: getPoolColor(pg.role),
      x: frameLeft,
      y: frameTop,
      width: Math.max(24, frameRight - frameLeft),
      height: Math.max(20, frameBottom - frameTop),
      labelPill: { x: frameLeft, y: frameTop, width: 0, height: 0, text: groupHeaderTitle(pg) },
    });
  }

  // Prevent stacked pool overlays from overlapping each other vertically without clipping spanned nodes
  for (let i = 0; i < poolOverlays.length; i++) {
    for (let j = i + 1; j < poolOverlays.length; j++) {
      const a = poolOverlays[i];
      const b = poolOverlays[j];
      const horizOverlap = a.x < b.x + b.width && a.x + a.width > b.x;
      if (!horizOverlap) continue;
      const top = a.y <= b.y ? a : b;
      const bot = a.y <= b.y ? b : a;
      const topNodes = poolNodeVerticalBounds.get(top.id);
      const botNodes = poolNodeVerticalBounds.get(bot.id);
      if (!topNodes || !botNodes) continue;
      // Only separate if the underlying node tiers are actually disjoint vertically
      if (topNodes.maxY >= botNodes.minY) continue;
      const overlapY = top.y + top.height - bot.y;
      if (overlapY > -4) {
        const midY = (topNodes.maxY + botNodes.minY) / 2;
        const clampedTopBottom = Math.max(topNodes.maxY + 2, midY - 2);
        const clampedBotTop = Math.min(botNodes.minY - 2, midY + 2);
        const botBottom = bot.y + bot.height;
        top.height = Math.max(16, clampedTopBottom - top.y);
        bot.y = clampedBotTop;
        bot.height = Math.max(16, botBottom - clampedBotTop);
      }
    }
  }
  const poolOverlayMap = new Map<string, BlueprintPoolOverlay>(
    poolOverlays.map((po) => [po.id, po])
  );

  // -------------------------------------------------------------------------
  // Strict 90° Orthogonal Bus Routing
  // -------------------------------------------------------------------------
  interface EdgePlan {
    index: number;
    spec: EdgeSpec;
    fromRect: Rect;
    toRect: Rect;
    fromNode?: PositionedNode;
    toNode?: PositionedNode;
    fromSide: Side;
    toSide: Side;
    start: Point;
    end: Point;
  }

  const edgePlans: EdgePlan[] = [];
  for (let i = 0; i < spec.edges.length; i++) {
    const e = spec.edges[i];
    const fromNode = nodeMap.get(e.from);
    const toNode = nodeMap.get(e.to);
    const fromRect = fromNode ?? groupMap.get(e.from) ?? poolOverlayMap.get(e.from);
    const toRect = toNode ?? groupMap.get(e.to) ?? poolOverlayMap.get(e.to);
    if (!fromRect || !toRect) continue;

    const { fromSide, toSide } =
      e.from === e.to
        ? { fromSide: 'right' as Side, toSide: 'top' as Side }
        : chooseSides(fromRect, toRect, e, spec.direction);

    edgePlans.push({
      index: i,
      spec: e,
      fromRect,
      toRect,
      fromNode,
      toNode,
      fromSide,
      toSide,
      start: { x: 0, y: 0 },
      end: { x: 0, y: 0 },
    });
  }

  // Distribute ports evenly along each (entity, side) sorted by opposite endpoint coordinate
  const portBuckets = new Map<string, Array<{ plan: EdgePlan; isFrom: boolean; sortKey: number }>>();
  const addPort = (entityId: string, side: Side, plan: EdgePlan, isFrom: boolean) => {
    const key = `${entityId}::${side}`;
    const other = isFrom ? plan.toRect : plan.fromRect;
    const horizSide = side === 'top' || side === 'bottom';
    const sortKey = horizSide ? other.x + other.width / 2 : other.y + other.height / 2;
    let bucket = portBuckets.get(key);
    if (!bucket) {
      bucket = [];
      portBuckets.set(key, bucket);
    }
    bucket.push({ plan, isFrom, sortKey });
  };

  for (const plan of edgePlans) {
    addPort(plan.spec.from, plan.fromSide, plan, true);
    addPort(plan.spec.to, plan.toSide, plan, false);
  }

  for (const [key, bucket] of portBuckets) {
    bucket.sort((a, b) => a.sortKey - b.sortKey || a.plan.index - b.plan.index);
    const [, side] = key.split('::') as [string, Side];
    const count = bucket.length;
    bucket.forEach((entry, idx) => {
      const rect = entry.isFrom ? entry.plan.fromRect : entry.plan.toRect;
      const node = entry.isFrom ? entry.plan.fromNode : entry.plan.toNode;
      const shape = node?.spec.shape;
      const rawFrac = count === 1 ? 0.5 : 0.22 + (0.56 * idx) / (count - 1);
      // Diamond & circle shapes meet cardinal axes cleanly at their boundary (project off-center ports onto boundary)
      const frac = shape === 'diamond' ? 0.5 : rawFrac;
      let pt: Point;
      if (shape === 'circle') {
        const cx = rect.x + rect.width / 2;
        const cy = rect.y + rect.height / 2;
        const rx = rect.width / 2;
        const ry = rect.height / 2;
        const spread = count === 1 ? 0 : ((idx / (count - 1)) - 0.5) * 0.7;
        const baseAngle =
          side === 'right' ? 0 : side === 'bottom' ? Math.PI / 2 : side === 'left' ? Math.PI : -Math.PI / 2;
        const theta = baseAngle + spread;
        pt = { x: cx + Math.cos(theta) * rx, y: cy + Math.sin(theta) * ry };
      } else if (side === 'left') {
        pt = { x: rect.x, y: rect.y + rect.height * frac };
      } else if (side === 'right') {
        pt = { x: rect.x + rect.width, y: rect.y + rect.height * frac };
      } else if (side === 'top') {
        pt = { x: rect.x + rect.width * frac, y: rect.y };
      } else {
        pt = { x: rect.x + rect.width * frac, y: rect.y + rect.height };
      }

      if (entry.isFrom) entry.plan.start = pt;
      else entry.plan.end = pt;
    });
  }

  const allNodesBounds: Rect = {
    x: Math.min(...nodes.map((n) => n.x), ...groups.map((g) => g.x), canvasPad),
    y: Math.min(...nodes.map((n) => n.y), ...groups.map((g) => g.y), canvasPad + headerHeight + legendReserve),
    width: 100,
    height: 100,
  };
  const maxBX = Math.max(
    ...nodes.map((n) => n.x + n.width),
    ...groups.map((g) => g.x + g.width),
    allNodesBounds.x + 100
  );
  const maxBY = Math.max(
    ...nodes.map((n) => n.y + n.height),
    ...groups.map((g) => g.y + g.height),
    allNodesBounds.y + 100
  );
  allNodesBounds.width = maxBX - allNodesBounds.x;
  allNodesBounds.height = maxBY - allNodesBounds.y;

  const edges: PositionedEdge[] = [];
  let astarLaneCounter = 0;

  for (let pIdx = 0; pIdx < edgePlans.length; pIdx++) {
    const plan = edgePlans[pIdx];
    const id = plan.spec.id ?? `edge_${plan.index}`;

    if (plan.spec.from === plan.spec.to) {
      const r = plan.fromRect;
      const outX = r.x + r.width + 18;
      const outY = r.y - 16;
      const pts: Point[] = [
        { x: r.x + r.width, y: r.y + r.height * 0.35 },
        { x: outX, y: r.y + r.height * 0.35 },
        { x: outX, y: outY },
        { x: r.x + r.width * 0.65, y: outY },
        { x: r.x + r.width * 0.65, y: r.y },
      ];
      edges.push({
        index: plan.index,
        id,
        spec: plan.spec,
        points: pts,
        fromSide: 'right',
        toSide: 'top',
      });
      continue;
    }

    const obstacles: Rect[] = [];
    for (const n of nodes) {
      if (n.spec.id !== plan.spec.from && n.spec.id !== plan.spec.to) {
        obstacles.push(n);
      }
    }
    if (plan.fromNode) obstacles.push(makeEndpointCore(plan.fromNode));
    if (plan.toNode) obstacles.push(makeEndpointCore(plan.toNode));

    const p1 = computeSafeStub(plan.start, plan.fromSide, obstacles, 14);
    const p2 = computeSafeStub(plan.end, plan.toSide, obstacles, 14);
    const laneShift = ((pIdx % 5) - 2) * 5;

    const canonicals = buildCanonicalOrthogonal(
      plan.start,
      plan.end,
      plan.fromSide,
      plan.toSide,
      p1,
      p2,
      laneShift
    );

    let chosen: Point[] | null = null;
    for (const cand of canonicals) {
      if (!polylineHitsAnyRect(cand, obstacles, 3)) {
        chosen = cand;
        break;
      }
    }

    if (!chosen) {
      const laneOffset = (astarLaneCounter++ % 4) * 8;
      chosen = routeOrthogonalAStar(
        plan.start,
        plan.end,
        p1,
        p2,
        obstacles,
        allNodesBounds,
        laneOffset
      );
    }

    edges.push({
      index: plan.index,
      id,
      spec: plan.spec,
      points: chosen,
      fromSide: plan.fromSide,
      toSide: plan.toSide,
    });
  }

  // Ensure all routed wires fit inside canvas bounds (expand gracefully if any perimeter bus detoured)
  let routeMinX = canvasPad;
  let routeMinY = canvasPad + headerHeight + legendReserve;
  let routeMaxX = width - canvasPad;
  let routeMaxY = height - canvasPad;
  for (const e of edges) {
    for (const pt of e.points) {
      routeMinX = Math.min(routeMinX, pt.x);
      routeMinY = Math.min(routeMinY, pt.y);
      routeMaxX = Math.max(routeMaxX, pt.x);
      routeMaxY = Math.max(routeMaxY, pt.y);
    }
  }

  const extraLeft = routeMinX < 18 ? Math.ceil(18 - routeMinX) : 0;
  const extraTop =
    routeMinY < canvasPad + headerHeight + legendReserve - 2
      ? Math.ceil(canvasPad + headerHeight + legendReserve - routeMinY + 6)
      : 0;
  if (extraLeft > 0 || extraTop > 0) {
    for (const n of nodes) {
      n.x += extraLeft;
      n.y += extraTop;
    }
    for (const g of groups) {
      g.x += extraLeft;
      g.y += extraTop;
    }
    for (const e of edges) {
      for (const pt of e.points) {
        pt.x += extraLeft;
        pt.y += extraTop;
      }
    }
    for (const tb of tierBreaks) {
      tb.x1 += extraLeft;
      tb.x2 += extraLeft;
      tb.y += extraTop;
    }
    for (const po of poolOverlays) {
      po.x += extraLeft;
      po.y += extraTop;
    }
    width += extraLeft;
    height += extraTop;
    routeMaxX += extraLeft;
    routeMaxY += extraTop;
  }
  if (routeMaxX + 20 > width) width = Math.ceil(routeMaxX + 20);
  if (routeMaxY + 20 > height) height = Math.ceil(routeMaxY + 20);

  // Re-center wire legend if canvas widened
  const finalWireLegend = layoutWireLegend(rawLegendItems, width, canvasPad + headerHeight);

  // -------------------------------------------------------------------------
  // Circled Execution Step Badges (`① ② ③`) & Zero-Collision Edge Labels
  // -------------------------------------------------------------------------
  const groupHeaders: Rect[] = groups.map((g) => ({
    x: g.x + 4,
    y: g.y + 3,
    width: Math.min(
      g.width - 8,
      Math.max(70, measureRichLine(groupHeaderTitle(g.spec), GROUP_TITLE_FONT, true, 'serif').width + 18)
    ),
    height: SYS_GROUP_HEADER_HEIGHT - 2,
  }));

  const stepBadges: Record<string, BlueprintStepBadge> = {};
  const placedBadgeRects: Rect[] = [];

  for (const edge of edges) {
    if (edge.spec.step === undefined) continue;
    const stepText = String(edge.spec.step);
    const r = SYS_STEP_BADGE_RADIUS;

    const segs: Array<{ a: Point; b: Point; len: number }> = [];
    for (let i = 0; i < edge.points.length - 1; i++) {
      const a = edge.points[i];
      const b = edge.points[i + 1];
      const len = Math.hypot(b.x - a.x, b.y - a.y);
      if (len >= 6) segs.push({ a, b, len });
    }
    segs.sort((a, b) => b.len - a.len);

    let bestPt: Point | null = null;
    let bestScore = Infinity;
    const ts = [0.42, 0.5, 0.32, 0.62, 0.25, 0.75];

    for (let sIdx = 0; sIdx < segs.length; sIdx++) {
      const seg = segs[sIdx];
      for (const t of ts) {
        const cx = seg.a.x + (seg.b.x - seg.a.x) * t;
        const cy = seg.a.y + (seg.b.y - seg.a.y) * t;
        const box: Rect = { x: cx - r, y: cy - r, width: r * 2, height: r * 2 };
        let penalty = sIdx * 10 + Math.abs(t - 0.45) * 20;
        if (nodes.some((n) => rectsOverlap(box, n, 2))) penalty += 5000;
        if (groupHeaders.some((gh) => rectsOverlap(box, gh, 2))) penalty += 500;
        if (placedBadgeRects.some((pr) => rectsOverlap(box, pr, 2))) penalty += 2000;
        if (penalty < bestScore) {
          bestScore = penalty;
          bestPt = { x: cx, y: cy };
        }
      }
    }

    if (bestPt) {
      stepBadges[edge.id] = { x: bestPt.x, y: bestPt.y, r, text: stepText };
      placedBadgeRects.push({
        x: bestPt.x - r,
        y: bestPt.y - r,
        width: r * 2,
        height: r * 2,
      });
    }
  }

  // Place edge labels with zero overlap against nodes, group headers, step badges, and other labels
  const placedLabels: Rect[] = [];
  const legendBlocked: Rect | null = finalWireLegend
    ? { x: 0, y: 0, width, height: finalWireLegend.y + finalWireLegend.height + 2 }
    : headerHeight > 0
      ? { x: 0, y: 0, width, height: canvasPad + headerHeight }
      : null;

  for (const edge of edges) {
    if (!edge.spec.label) continue;
    const { width: bw, height: bh } = measureEdgeLabelBox(edge.spec.label);
    const segs: Array<{ a: Point; b: Point; len: number }> = [];
    for (let i = 0; i < edge.points.length - 1; i++) {
      const a = edge.points[i];
      const b = edge.points[i + 1];
      const len = Math.hypot(b.x - a.x, b.y - a.y);
      if (len >= 4) segs.push({ a, b, len });
    }
    segs.sort((a, b) => b.len - a.len);

    const candidates: Array<{ cx: number; cy: number; penalty: number }> = [];
    const tVals = [0.5, 0.38, 0.62, 0.28, 0.72, 0.18, 0.82];
    const offsets = [0, -(bh / 2 + 8), bh / 2 + 8, -(bh + 14), bh + 14, -(bh + 24), bh + 24];

    for (let sRank = 0; sRank < segs.length; sRank++) {
      const seg = segs[sRank];
      const dx = seg.b.x - seg.a.x;
      const dy = seg.b.y - seg.a.y;
      const nx = -dy / seg.len;
      const ny = dx / seg.len;
      for (const t of tVals) {
        const bx = seg.a.x + dx * t;
        const by = seg.a.y + dy * t;
        for (const off of offsets) {
          candidates.push({
            cx: bx + nx * off,
            cy: by + ny * off,
            penalty: sRank * 16 + Math.abs(t - 0.5) * 32 + Math.abs(off) * 1.15,
          });
        }
      }
    }

    let bestBox: Rect | null = null;
    let bestScore = Infinity;

    for (const cand of candidates) {
      const box: Rect = {
        x: cand.cx - bw / 2,
        y: cand.cy - bh / 2,
        width: bw,
        height: bh,
      };
      let score = cand.penalty;
      if (nodes.some((n) => rectsOverlap(box, n, 2.5))) score += 10000;
      if (placedLabels.some((pl) => rectsOverlap(box, pl, 2.5))) score += 8000;
      if (placedBadgeRects.some((pb) => rectsOverlap(box, pb, 2.5))) score += 4000;
      if (groupHeaders.some((gh) => rectsOverlap(box, gh, 2))) score += 1500;
      if (legendBlocked && rectsOverlap(box, legendBlocked, 2)) score += 3000;
      if (box.x < 4 || box.y < 4 || box.x + box.width > width - 4 || box.y + box.height > height - 4) {
        score += 2500;
      }

      if (score < bestScore) {
        bestScore = score;
        bestBox = box;
      }
    }

    if (bestBox) {
      // If label sits near edge of canvas, expand canvas cleanly so it is never clipped
      if (bestBox.x < 4) {
        const dx = Math.ceil(6 - bestBox.x);
        for (const n of nodes) n.x += dx;
        for (const g of groups) g.x += dx;
        for (const e of edges) {
          for (const pt of e.points) pt.x += dx;
          if (e.labelBox) e.labelBox.x += dx;
        }
        for (const tb of tierBreaks) {
          tb.x1 += dx;
          tb.x2 += dx;
        }
        for (const po of poolOverlays) {
          po.x += dx;
        }
        for (const key of Object.keys(stepBadges)) stepBadges[key].x += dx;
        for (const pl of placedLabels) pl.x += dx;
        bestBox.x += dx;
        width += dx;
      }
      if (bestBox.x + bestBox.width > width - 4) {
        width = Math.ceil(bestBox.x + bestBox.width + 10);
      }
      if (bestBox.y + bestBox.height > height - 4) {
        height = Math.ceil(bestBox.y + bestBox.height + 10);
      }
      edge.labelBox = bestBox;
      placedLabels.push(bestBox);
    }
  }

  // Position white-backed label pills for cross-node pool overlays with zero collisions
  const placedPoolPills: Rect[] = [];
  for (const po of poolOverlays) {
    const pm = measureRichLine(po.label, 9.2, true, 'sans');
    const pillW = Math.ceil(pm.width + 12);
    const pillH = 17;

    const pillCandidates: Array<{ x: number; y: number; penalty: number }> = [
      // Top-left straddling the top dash-dot border
      { x: po.x + 10, y: po.y - pillH / 2, penalty: 0 },
      // Top-right straddling the top dash-dot border
      { x: po.x + po.width - pillW - 10, y: po.y - pillH / 2, penalty: 6 },
      // Right side outside pool frame, vertically centered (always clear of inner nodes!)
      { x: po.x + po.width + 6, y: po.y + (po.height - pillH) / 2, penalty: 12 },
      // Bottom-left straddling bottom border
      { x: po.x + 10, y: po.y + po.height - pillH / 2, penalty: 16 },
      // Left side outside pool frame, vertically centered
      { x: po.x - pillW - 6, y: po.y + (po.height - pillH) / 2, penalty: 22 },
    ];

    let bestPill: Rect = { x: po.x + po.width + 6, y: po.y + (po.height - pillH) / 2, width: pillW, height: pillH };
    let bestScore = Infinity;

    for (const cand of pillCandidates) {
      const box: Rect = { x: cand.x, y: cand.y, width: pillW, height: pillH };
      let score = cand.penalty;
      if (nodes.some((n) => rectsOverlap(box, n, 2.5))) score += 10000;
      if (groupHeaders.some((gh) => rectsOverlap(box, gh, 2.5))) score += 6000;
      if (placedLabels.some((pl) => rectsOverlap(box, pl, 2.5))) score += 5000;
      if (placedBadgeRects.some((pb) => rectsOverlap(box, pb, 2.5))) score += 4000;
      if (placedPoolPills.some((pp) => rectsOverlap(box, pp, 2.5))) score += 8000;
      if (legendBlocked && rectsOverlap(box, legendBlocked, 2)) score += 3000;
      if (score < bestScore) {
        bestScore = score;
        bestPill = box;
      }
    }

    po.labelPill = {
      x: bestPill.x,
      y: bestPill.y,
      width: bestPill.width,
      height: bestPill.height,
      text: po.label,
    };
    placedPoolPills.push(bestPill);
  }

  // Expand canvas bounds cleanly if any pool overlay frame or label pill extends near/past edges
  if (poolOverlays.length > 0) {
    let poMinX = Infinity;
    let poMinY = Infinity;
    let poMaxX = -Infinity;
    let poMaxY = -Infinity;
    for (const po of poolOverlays) {
      poMinX = Math.min(poMinX, po.x, po.labelPill.x);
      poMinY = Math.min(poMinY, po.y, po.labelPill.y);
      poMaxX = Math.max(poMaxX, po.x + po.width, po.labelPill.x + po.labelPill.width);
      poMaxY = Math.max(poMaxY, po.y + po.height, po.labelPill.y + po.labelPill.height);
    }
    const minAllowedY = canvasPad + headerHeight + legendReserve;
    const dx = poMinX < 14 ? Math.ceil(14 - poMinX) : 0;
    const dy = poMinY < minAllowedY ? Math.ceil(minAllowedY - poMinY + 4) : 0;
    if (dx > 0 || dy > 0) {
      for (const n of nodes) {
        n.x += dx;
        n.y += dy;
      }
      for (const g of groups) {
        g.x += dx;
        g.y += dy;
      }
      for (const e of edges) {
        for (const pt of e.points) {
          pt.x += dx;
          pt.y += dy;
        }
        if (e.labelBox) {
          e.labelBox.x += dx;
          e.labelBox.y += dy;
        }
      }
      for (const tb of tierBreaks) {
        tb.x1 += dx;
        tb.x2 += dx;
        tb.y += dy;
      }
      for (const key of Object.keys(stepBadges)) {
        stepBadges[key].x += dx;
        stepBadges[key].y += dy;
      }
      for (const po of poolOverlays) {
        po.x += dx;
        po.y += dy;
        po.labelPill.x += dx;
        po.labelPill.y += dy;
      }
      width += dx;
      height += dy;
      poMaxX += dx;
      poMaxY += dy;
    }
    if (poMaxX + 16 > width) width = Math.ceil(poMaxX + 16);
    if (poMaxY + 16 > height) height = Math.ceil(poMaxY + 16);
  }

  const resolvedWireLegend = layoutWireLegend(rawLegendItems, width, canvasPad + headerHeight);

  const systemData: BlueprintSystemData = {
    nodeMetrics,
    tierBreaks,
    stepBadges,
    poolOverlays: poolOverlays.length > 0 ? poolOverlays : undefined,
    wireLegend: resolvedWireLegend ?? finalWireLegend,
  };

  return {
    system: 'systems-blueprint',
    systemData: systemData as unknown as Record<string, unknown>,
    styleAudit: audit,
    spec,
    width: Math.ceil(width),
    height: Math.ceil(height),
    offsetX: shiftX,
    offsetY: shiftY,
    headerHeight,
    nodes,
    groups,
    edges,
    nodeMap,
    groupMap,
  };
}
