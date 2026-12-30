import { layoutPlot } from './plot';
import { layoutPanels } from './panels';
import { getDesignSystem } from '../systems';
import ELK, { ElkNode, ElkExtendedEdge } from 'elkjs/lib/elk.bundled.js';
import {
  DiagramLayout,
  DiagramSpec,
  GroupSpec,
  LayoutDirection,
  NodeSpec,
  PositionedEdge,
  PositionedGroup,
  PositionedNode,
} from './schema';
import { isTensorShape, measureNodeContent } from './content';
import { measureRichLine, ownLookup, sanitizeSvgColor } from './math';

const elk = new ELK();

const ELK_DIR: Record<LayoutDirection, string> = {
  LR: 'RIGHT',
  TB: 'DOWN',
  RL: 'LEFT',
  BT: 'UP',
};

const GROUP_HEADER_HEIGHT = 34;
const NODE_BADGE_CLEARANCE = 8;

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface Point {
  x: number;
  y: number;
}

export function rectsOverlap(a: Rect, b: Rect, margin = 0): boolean {
  return (
    a.x - margin < b.x + b.width &&
    a.x + a.width + margin > b.x &&
    a.y - margin < b.y + b.height &&
    a.y + a.height + margin > b.y
  );
}

export function computeNodeSize(node: NodeSpec): { width: number; height: number } {
  if (node.width && node.height) {
    return { width: node.width, height: node.height };
  }

  const { width: contentWidth, height: contentHeight } = measureNodeContent(node);

  let autoWidth: number;
  let autoHeight: number;

  switch (node.shape) {
    case 'circle': {
      const diameter = Math.max(38, Math.ceil(Math.max(contentWidth, contentHeight) + 18));
      autoWidth = diameter;
      autoHeight = diameter;
      break;
    }
    case 'diamond': {
      autoWidth = Math.max(100, Math.ceil(contentWidth * 1.52 + 32));
      autoHeight = Math.max(60, Math.ceil(contentHeight * 1.7 + 22));
      break;
    }
    case 'pill': {
      autoWidth = Math.max(96, Math.ceil(contentWidth + 36));
      autoHeight = Math.max(40, Math.ceil(contentHeight + 18));
      break;
    }
    case 'cylinder': {
      autoWidth = Math.max(114, Math.ceil(contentWidth + 32));
      autoHeight = Math.max(62, Math.ceil(contentHeight + 30));
      break;
    }
    case 'tensor': {
      autoWidth = Math.max(118, Math.ceil(contentWidth + 38));
      autoHeight = Math.max(58, Math.ceil(contentHeight + 28));
      break;
    }
    case 'stack': {
      autoWidth = Math.max(128, Math.ceil(contentWidth + 38));
      autoHeight = Math.max(56, Math.ceil(contentHeight + 26));
      break;
    }
    case 'note': {
      autoWidth = Math.max(120, Math.ceil(contentWidth + 24));
      autoHeight = Math.max(40, Math.ceil(contentHeight + 18));
      break;
    }
    default: {
      autoWidth = Math.max(112, Math.ceil(contentWidth + 30));
      autoHeight = Math.max(46, Math.ceil(contentHeight + 20));
      break;
    }
  }

  return {
    width: node.width ?? Math.ceil(autoWidth / 2) * 2,
    height: node.height ?? Math.ceil(autoHeight / 2) * 2,
  };
}

function measureEdgeLabelBox(label: string): { width: number; height: number } {
  const m = measureRichLine(label, 10.5, false, isTensorShape(label) ? 'mono' : 'sans');
  return {
    width: Math.ceil(m.width + 14),
    height: Math.ceil(Math.max(19, m.height + 7)),
  };
}

/** Drops `parent` links that would form a cycle, so every group stays reachable from the root. */
function breakGroupCycles(groups: GroupSpec[]): GroupSpec[] {
  const parentOf = new Map(groups.map((g) => [g.id, g.parent]));
  return groups.map((g) => {
    const seen = new Set<string>([g.id]);
    let curr = g.parent;
    while (curr) {
      if (seen.has(curr)) {
        parentOf.set(g.id, undefined);
        return { ...g, parent: undefined };
      }
      seen.add(curr);
      curr = parentOf.get(curr);
    }
    return g;
  });
}

function groupBadgeWidth(badge: string): number {
  return Math.max(28, badge.length * 6.8 + 14);
}

/** Minimum width that keeps a group's title and badge from colliding or spilling out. */
function groupHeaderWidth(g: GroupSpec): number {
  const badgeW = g.badge ? groupBadgeWidth(g.badge) + 18 : 0;
  return Math.ceil(measureRichLine(g.label, 11.5, true).width + badgeW + 30);
}

function getGroupDepth(groupId: string, groupById: Map<string, GroupSpec>): number {
  let depth = 0;
  const visited = new Set<string>();
  let curr = groupById.get(groupId);
  while (curr?.parent && groupById.has(curr.parent) && !visited.has(curr.parent)) {
    visited.add(curr.parent);
    depth++;
    curr = groupById.get(curr.parent);
  }
  return depth;
}

/**
 * Identifies feedback / cycle-creating edges (especially curved residual/retry arcs)
 * so they don't scramble ELK's monotonic forward layer ordering.
 */
function findFeedbackEdgeIndices(spec: DiagramSpec): Set<number> {
  const feedback = new Set<number>();

  // Explicit curved skip/feedback arcs with arc !== 0 should never invert main DAG flow
  const nodeIndex = new Map<string, number>();
  spec.nodes.forEach((n, idx) => nodeIndex.set(n.id, idx));

  const adj = new Map<string, Array<{ to: string; edgeIdx: number }>>();
  for (let i = 0; i < spec.edges.length; i++) {
    const e = spec.edges[i];
    if (e.from === e.to) {
      feedback.add(i);
      continue;
    }
    if (e.arc !== undefined && e.arc !== 0) {
      // If it goes backwards in declared node order, treat as feedback arc for ELK layering
      const fi = nodeIndex.get(e.from);
      const ti = nodeIndex.get(e.to);
      if (fi !== undefined && ti !== undefined && fi > ti) {
        feedback.add(i);
        continue;
      }
      // Also skip long curved skip arcs from distorting layer spacing
      if (e.curve === 'curved') {
        feedback.add(i);
        continue;
      }
    }
    if (!adj.has(e.from)) adj.set(e.from, []);
    adj.get(e.from)!.push({ to: e.to, edgeIdx: i });
  }

  // DFS cycle detection on remaining edges to break any remaining cycles cleanly
  const state = new Map<string, 0 | 1 | 2>(); // 0=unvisited, 1=visiting, 2=done
  function dfs(u: string) {
    state.set(u, 1);
    for (const { to, edgeIdx } of adj.get(u) ?? []) {
      if (feedback.has(edgeIdx)) continue;
      const st = state.get(to) ?? 0;
      if (st === 1) {
        feedback.add(edgeIdx);
      } else if (st === 0) {
        dfs(to);
      }
    }
    state.set(u, 2);
  }

  for (const n of spec.nodes) {
    if ((state.get(n.id) ?? 0) === 0) dfs(n.id);
  }

  return feedback;
}

function applyStandaloneEntityColors(inputSpec: DiagramSpec): DiagramSpec {
  if (!inputSpec.entityColors) return inputSpec;
  const cleanMap: Record<string, string> = Object.create(null);
  let count = 0;
  for (const [k, v] of Object.entries(inputSpec.entityColors)) {
    const clean = sanitizeSvgColor(v);
    if (clean) {
      cleanMap[k] = clean;
      count++;
    }
  }
  if (count === 0) return inputSpec;
  const nodes = inputSpec.nodes.map((n) => {
    if (n.color) return n;
    const mapped = ownLookup(cleanMap, n.label) ?? ownLookup(cleanMap, n.id);
    return mapped ? { ...n, color: mapped } : n;
  });
  const plot = inputSpec.plot
    ? {
        ...inputSpec.plot,
        entityColors: Object.assign(Object.create(null), cleanMap, inputSpec.plot.entityColors ?? {}),
      }
    : undefined;
  return { ...inputSpec, entityColors: cleanMap, nodes, ...(plot ? { plot } : {}) };
}

export async function layoutDiagram(inputSpec: DiagramSpec): Promise<DiagramLayout> {
  if (inputSpec.panels?.length) return layoutPanels(inputSpec, layoutDiagram);
  const resolvedSpec = applyStandaloneEntityColors(inputSpec);
  if (resolvedSpec.system) return getDesignSystem(resolvedSpec.system).layout(resolvedSpec);
  if (resolvedSpec.plot) return layoutPlot(resolvedSpec);
  const spec: DiagramSpec = { ...resolvedSpec, groups: breakGroupCycles(resolvedSpec.groups) };
  // Crisp, compact base spacing; ELK widens individual edges via elkEdge.labels without creating 180px voids
  const nodeSpacing = Math.max(spec.spacing?.node ?? 24, 20);
  const layerSpacing = Math.max(spec.spacing?.layer ?? 38, 32);
  const defaultGroupPadding = Math.max(spec.spacing?.group ?? 18, 16);

  const groupById = new Map<string, GroupSpec>();
  for (const g of spec.groups) groupById.set(g.id, g);

  const nodeSizes = new Map<string, { width: number; height: number }>();
  for (const n of spec.nodes) {
    nodeSizes.set(n.id, computeNodeSize(n));
  }

  const elkNodeMap = new Map<string, ElkNode>();
  for (const g of spec.groups) {
    const pad = g.padding ?? defaultGroupPadding;
    const gDir = g.direction ?? spec.direction;
    const badgeTop = spec.nodes.some((n) => n.group === g.id && n.badge) ? NODE_BADGE_CLEARANCE : 0;
    elkNodeMap.set(g.id, {
      id: g.id,
      layoutOptions: {
        'elk.direction': ELK_DIR[gDir],
        'elk.padding': `[top=${pad + GROUP_HEADER_HEIGHT + badgeTop},left=${pad},bottom=${pad},right=${pad}]`,
        // Reserve room for the title bar here; widening afterwards would push into siblings
        'elk.nodeSize.constraints': 'MINIMUM_SIZE',
        'elk.nodeSize.minimum': `(${groupHeaderWidth(g)}, ${pad * 2 + GROUP_HEADER_HEIGHT})`,
        'elk.contentAlignment': 'H_CENTER V_TOP',
        'elk.spacing.nodeNode': String(Math.max(18, nodeSpacing - 4)),
        'elk.layered.spacing.nodeNodeBetweenLayers': String(Math.max(30, layerSpacing - 4)),
        'elk.spacing.edgeNode': '16',
        'elk.spacing.edgeEdge': '12',
      },
      children: [],
    });
  }

  const rootChildren: ElkNode[] = [];
  for (const g of spec.groups) {
    const gNode = elkNodeMap.get(g.id)!;
    if (g.parent && elkNodeMap.has(g.parent)) {
      elkNodeMap.get(g.parent)!.children!.push(gNode);
    } else {
      rootChildren.push(gNode);
    }
  }

  for (const n of spec.nodes) {
    const size = nodeSizes.get(n.id)!;
    const leaf: ElkNode = {
      id: n.id,
      width: size.width,
      height: size.height,
    };
    if (n.group && elkNodeMap.has(n.group)) {
      elkNodeMap.get(n.group)!.children!.push(leaf);
    } else {
      rootChildren.push(leaf);
    }
  }

  const validIds = new Set<string>([
    ...spec.nodes.map((n) => n.id),
    ...spec.groups.map((g) => g.id),
  ]);

  const feedbackIndices = findFeedbackEdgeIndices(spec);
  const hasMixedDirections = spec.groups.some(
    (g) => g.direction !== undefined && g.direction !== spec.direction
  );

  // Build node -> group lookup so in SEPARATE_CHILDREN mode we place each edge in its proper container
  const nodeGroupOf = new Map<string, string>();
  for (const n of spec.nodes) {
    if (n.group && elkNodeMap.has(n.group)) nodeGroupOf.set(n.id, n.group);
  }

  function topLevelOwner(id: string): string {
    let curr = nodeGroupOf.get(id) ?? id;
    const visited = new Set<string>();
    while (groupById.get(curr)?.parent && !visited.has(curr)) {
      visited.add(curr);
      curr = groupById.get(curr)!.parent!;
    }
    return curr;
  }

  const elkEdges: ElkExtendedEdge[] = [];
  const rootPairSeen = new Set<string>();

  for (let idx = 0; idx < spec.edges.length; idx++) {
    const e = spec.edges[idx];
    if (!validIds.has(e.from) || !validIds.has(e.to) || feedbackIndices.has(idx)) continue;

    if (hasMixedDirections) {
      const fromGroup = nodeGroupOf.get(e.from);
      const toGroup = nodeGroupOf.get(e.to);
      if (fromGroup && fromGroup === toGroup) {
        // Intra-group edge: attach directly inside the group so TB layout orders children vertically!
        const gNode = elkNodeMap.get(fromGroup)!;
        if (!gNode.edges) gNode.edges = [];
        gNode.edges.push({
          id: `elk_e_${idx}`,
          sources: [e.from],
          targets: [e.to],
        });
      } else {
        // Cross-group edge: promote to macro group/node endpoints at root so outer LR layers groups cleanly!
        const srcTop = topLevelOwner(e.from);
        const tgtTop = topLevelOwner(e.to);
        const pairKey = `${srcTop}->${tgtTop}`;
        if (srcTop !== tgtTop && !rootPairSeen.has(pairKey)) {
          rootPairSeen.add(pairKey);
          const elkEdge: ElkExtendedEdge = {
            id: `elk_macro_${idx}`,
            sources: [srcTop],
            targets: [tgtTop],
          };
          if (e.label) {
            const lb = measureEdgeLabelBox(e.label);
            elkEdge.labels = [
              {
                text: e.label,
                width: lb.width + 8,
                height: lb.height + 4,
                layoutOptions: { 'elk.edgeLabels.placement': 'CENTER' },
              },
            ];
          }
          elkEdges.push(elkEdge);
        }
      }
    } else {
      const elkEdge: ElkExtendedEdge = {
        id: `elk_e_${idx}`,
        sources: [e.from],
        targets: [e.to],
      };
      if (e.label) {
        const lb = measureEdgeLabelBox(e.label);
        elkEdge.labels = [
          {
            text: e.label,
            width: lb.width + 4,
            height: lb.height + 2,
            layoutOptions: { 'elk.edgeLabels.placement': 'CENTER' },
          },
        ];
      }
      elkEdges.push(elkEdge);
    }
  }

  const rootGraph: ElkNode = {
    id: 'root',
    layoutOptions: {
      'elk.algorithm': 'layered',
      'elk.direction': ELK_DIR[spec.direction],
      'elk.hierarchyHandling': hasMixedDirections ? 'SEPARATE_CHILDREN' : 'INCLUDE_CHILDREN',
      'elk.edgeRouting': 'ORTHOGONAL',
      'elk.spacing.nodeNode': String(nodeSpacing),
      'elk.layered.spacing.nodeNodeBetweenLayers': String(
        hasMixedDirections ? Math.max(layerSpacing + 18, 64) : layerSpacing
      ),
      'elk.spacing.edgeNode': '18',
      'elk.spacing.edgeEdge': '14',
      'elk.layered.spacing.edgeNodeBetweenLayers': '18',
      'elk.layered.spacing.edgeEdgeBetweenLayers': '14',
      'elk.layered.crossingMinimization.strategy': 'LAYER_SWEEP',
      'elk.layered.nodePlacement.strategy': 'BRANDES_KOEPF',
      'elk.layered.considerModelOrder.strategy': 'NODES_AND_EDGES',
    },
    children: rootChildren,
    edges: elkEdges,
  };

  const laidOut = await elk.layout(rootGraph);

  // First pass: collect absolute coordinates of every node & group
  const absPositions = new Map<string, Rect>();
  const rawElkEdges: Array<{
    idx: number;
    ownerId: string;
    container?: string;
    sections: Array<{ startPoint: Point; endPoint: Point; bendPoints?: Point[] }>;
  }> = [];

  function walk(node: ElkNode, parentX: number, parentY: number) {
    const x = parentX + (node.x ?? 0);
    const y = parentY + (node.y ?? 0);
    if (node.id !== 'root') {
      absPositions.set(node.id, {
        x,
        y,
        width: node.width ?? 100,
        height: node.height ?? 48,
      });
    }
    if (node.edges) {
      for (const edge of node.edges as Array<
        ElkExtendedEdge & {
          container?: string;
          sections?: Array<{ startPoint: Point; endPoint: Point; bendPoints?: Point[] }>;
        }
      >) {
        const m = edge.id.match(/^elk_e_(\d+)$/);
        if (m && edge.sections && edge.sections.length > 0) {
          rawElkEdges.push({
            idx: Number(m[1]),
            ownerId: node.id,
            container: edge.container,
            sections: edge.sections,
          });
        }
      }
    }
    if (node.children) {
      for (const child of node.children) {
        walk(child, x, y);
      }
    }
  }
  walk(laidOut, 0, 0);

  // Resolve ELK edge section coordinates relative to their true container (supports INCLUDE_CHILDREN)
  const elkEdgePaths = new Map<number, Point[]>();
  for (const re of rawElkEdges) {
    const containerId = re.container && re.container !== 'root' ? re.container : re.ownerId;
    const origin =
      containerId && containerId !== 'root' ? absPositions.get(containerId) : undefined;
    const ox = origin?.x ?? 0;
    const oy = origin?.y ?? 0;
    const sec = re.sections[0];
    const pts: Point[] = [
      { x: ox + sec.startPoint.x, y: oy + sec.startPoint.y },
      ...(sec.bendPoints ?? []).map((bp) => ({ x: ox + bp.x, y: oy + bp.y })),
      { x: ox + sec.endPoint.x, y: oy + sec.endPoint.y },
    ];
    elkEdgePaths.set(re.idx, simplifyOrthogonal(pts));
  }

  // Apply manual position overrides
  const positionedNodes: PositionedNode[] = spec.nodes.map((n) => {
    const size = nodeSizes.get(n.id)!;
    const autoPos = absPositions.get(n.id) ?? { x: 0, y: 0, width: size.width, height: size.height };
    const isManual = Array.isArray(n.pos);
    return {
      spec: n,
      x: isManual ? n.pos![0] : Math.round(autoPos.x),
      y: isManual ? n.pos![1] : Math.round(autoPos.y),
      width: size.width,
      height: size.height,
      isManual,
    };
  });

  const nodeMap = new Map<string, PositionedNode>();
  for (const pn of positionedNodes) nodeMap.set(pn.spec.id, pn);

  // Recompute group bounds tightly around their member nodes & nested child groups
  const groupsWithDepth = spec.groups
    .map((g) => ({ spec: g, depth: getGroupDepth(g.id, groupById) }))
    .sort((a, b) => b.depth - a.depth);

  const groupMap = new Map<string, PositionedGroup>();
  for (const { spec: g, depth } of groupsWithDepth) {
    const pad = g.padding ?? defaultGroupPadding;
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    let hasTopBadge = false;

    for (const pn of positionedNodes) {
      if (pn.spec.group === g.id) {
        minX = Math.min(minX, pn.x);
        minY = Math.min(minY, pn.y);
        maxX = Math.max(maxX, pn.x + pn.width);
        maxY = Math.max(maxY, pn.y + pn.height);
        if (pn.spec.badge) hasTopBadge = true;
      }
    }

    for (const childGroup of groupMap.values()) {
      if (childGroup.spec.parent === g.id) {
        minX = Math.min(minX, childGroup.x);
        minY = Math.min(minY, childGroup.y);
        maxX = Math.max(maxX, childGroup.x + childGroup.width);
        maxY = Math.max(maxY, childGroup.y + childGroup.height);
      }
    }

    const extraTop = hasTopBadge ? NODE_BADGE_CLEARANCE : 0;
    const minHeaderWidth = groupHeaderWidth(g);

    if (Number.isFinite(minX)) {
      const rawW = Math.round(maxX - minX + pad * 2);
      const gw = Math.max(rawW, minHeaderWidth);
      const centerX = (minX + maxX) / 2;
      groupMap.set(g.id, {
        spec: g,
        x: Math.round(centerX - gw / 2),
        y: Math.round(minY - pad - GROUP_HEADER_HEIGHT - extraTop),
        width: gw,
        height: Math.round(maxY - minY + pad * 2 + GROUP_HEADER_HEIGHT + extraTop),
        depth,
      });
    } else {
      const fallback = absPositions.get(g.id) ?? { x: 0, y: 0, width: 160, height: 100 };
      groupMap.set(g.id, {
        spec: g,
        x: Math.round(fallback.x),
        y: Math.round(fallback.y),
        width: Math.max(Math.round(fallback.width), minHeaderWidth),
        height: Math.round(fallback.height),
        depth,
      });
    }
  }

  const positionedGroups = Array.from(groupMap.values()).sort((a, b) => a.depth - b.depth);

  // Route ALL edges with full obstacle avoidance (using ELK routes when valid + obstacle-aware detouring!)
  const positionedEdges = routeAllEdges(
    spec,
    positionedNodes,
    positionedGroups,
    nodeMap,
    groupMap,
    elkEdgePaths
  );

  // Place ALL edge labels with zero collision against nodes, group headers, and other labels
  placeAllEdgeLabels(positionedEdges, positionedNodes, positionedGroups);

  // Compute final global bounding box across nodes, groups, routed edge paths, and placed edge labels
  let headerHeight = 0;
  if (spec.title) headerHeight += 28;
  if (spec.subtitle) headerHeight += 18;
  if (headerHeight > 0) headerHeight += 16;

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  const expand = (x: number, y: number, w = 0, h = 0) => {
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x + w);
    maxY = Math.max(maxY, y + h);
  };

  for (const pn of positionedNodes) {
    expand(pn.x, pn.y - (pn.spec.badge ? 10 : 0), pn.width + (pn.spec.badge ? 6 : 0), pn.height + (pn.spec.badge ? 10 : 0));
  }
  for (const pg of positionedGroups) {
    expand(pg.x, pg.y, pg.width, pg.height);
  }
  for (const pe of positionedEdges) {
    for (const pt of sampleEdgePath(pe, 16)) {
      expand(pt.x - 4, pt.y - 4, 8, 8);
    }
    if (pe.labelBox) {
      expand(pe.labelBox.x - 2, pe.labelBox.y - 2, pe.labelBox.width + 4, pe.labelBox.height + 4);
    }
  }

  if (!Number.isFinite(minX)) {
    minX = 0;
    minY = 0;
    maxX = 400;
    maxY = 200;
  }

  const padding = spec.padding ?? 32;
  const titleWidth = Math.max(
    spec.title ? measureRichLine(spec.title, 16.5, true).width : 0,
    spec.subtitle ? measureRichLine(spec.subtitle, 11.5).width : 0
  );
  const contentW = Math.round(maxX - minX + padding * 2);
  const contentH = Math.round(maxY - minY + padding * 2 + headerHeight);
  // Small diagrams under a long title grow to fit it, with the content kept centered
  const width = Math.max(260, contentW, Math.ceil(titleWidth + padding * 2));
  const height = Math.max(140, contentH);
  const offsetX = Math.round(padding - minX + (width - contentW) / 2);
  const offsetY = Math.round(padding + headerHeight - minY + (height - contentH) / 2);

  // Shift every coordinate cleanly into positive SVG canvas space
  for (const pn of positionedNodes) {
    pn.x += offsetX;
    pn.y += offsetY;
  }
  for (const pg of positionedGroups) {
    pg.x += offsetX;
    pg.y += offsetY;
  }
  for (const pe of positionedEdges) {
    pe.points = pe.points.map((pt) => ({ x: pt.x + offsetX, y: pt.y + offsetY }));
    if (pe.labelBox) {
      pe.labelBox = {
        ...pe.labelBox,
        x: pe.labelBox.x + offsetX,
        y: pe.labelBox.y + offsetY,
      };
    }
  }

  return {
    spec,
    width,
    height,
    offsetX,
    offsetY,
    headerHeight,
    nodes: positionedNodes,
    groups: positionedGroups,
    edges: positionedEdges,
    nodeMap,
    groupMap,
  };
}

function getTargetRect(
  id: string,
  nodeMap: Map<string, PositionedNode>,
  groupMap: Map<string, PositionedGroup>
): Rect | null {
  return nodeMap.get(id) ?? groupMap.get(id) ?? null;
}

function pickSides(
  from: Rect,
  to: Rect,
  direction: LayoutDirection,
  fromPref: 'top' | 'bottom' | 'left' | 'right' | 'auto',
  toPref: 'top' | 'bottom' | 'left' | 'right' | 'auto'
): { fromSide: 'top' | 'bottom' | 'left' | 'right'; toSide: 'top' | 'bottom' | 'left' | 'right' } {
  const fc = { x: from.x + from.width / 2, y: from.y + from.height / 2 };
  const tc = { x: to.x + to.width / 2, y: to.y + to.height / 2 };
  const dx = tc.x - fc.x;
  const dy = tc.y - fc.y;

  let autoFrom: 'top' | 'bottom' | 'left' | 'right';
  let autoTo: 'top' | 'bottom' | 'left' | 'right';

  const horizontalBias = direction === 'LR' || direction === 'RL' ? 0.65 : 1.35;

  if (Math.abs(dx) >= Math.abs(dy) * horizontalBias) {
    if (dx >= 0) {
      autoFrom = 'right';
      autoTo = 'left';
    } else {
      autoFrom = 'left';
      autoTo = 'right';
    }
  } else {
    if (dy >= 0) {
      autoFrom = 'bottom';
      autoTo = 'top';
    } else {
      autoFrom = 'top';
      autoTo = 'bottom';
    }
  }

  return {
    fromSide: fromPref === 'auto' ? autoFrom : fromPref,
    toSide: toPref === 'auto' ? autoTo : toPref,
  };
}

function anchorPoint(
  rect: Rect,
  side: 'top' | 'bottom' | 'left' | 'right',
  slotOffset = 0
): Point {
  const cx = rect.x + rect.width / 2;
  const cy = rect.y + rect.height / 2;
  switch (side) {
    case 'top':
      return { x: cx + slotOffset, y: rect.y };
    case 'bottom':
      return { x: cx + slotOffset, y: rect.y + rect.height };
    case 'left':
      return { x: rect.x, y: cy + slotOffset };
    case 'right':
      return { x: rect.x + rect.width, y: cy + slotOffset };
  }
}

function sideNormal(side: 'top' | 'bottom' | 'left' | 'right'): Point {
  switch (side) {
    case 'top':
      return { x: 0, y: -1 };
    case 'bottom':
      return { x: 0, y: 1 };
    case 'left':
      return { x: -1, y: 0 };
    case 'right':
      return { x: 1, y: 0 };
  }
}

function segmentHitsRect(p1: Point, p2: Point, r: Rect, pad = 6): boolean {
  const rx1 = r.x - pad;
  const ry1 = r.y - pad;
  const rx2 = r.x + r.width + pad;
  const ry2 = r.y + r.height + pad;

  const minX = Math.min(p1.x, p2.x);
  const maxX = Math.max(p1.x, p2.x);
  const minY = Math.min(p1.y, p2.y);
  const maxY = Math.max(p1.y, p2.y);
  if (maxX <= rx1 || minX >= rx2 || maxY <= ry1 || minY >= ry2) return false;

  const steps = Math.max(12, Math.ceil(Math.hypot(p2.x - p1.x, p2.y - p1.y) / 10));
  for (let i = 1; i < steps; i++) {
    const t = i / steps;
    const x = p1.x + (p2.x - p1.x) * t;
    const y = p1.y + (p2.y - p1.y) * t;
    if (x > rx1 && x < rx2 && y > ry1 && y < ry2) return true;
  }
  return false;
}

function polylineHitsObstacles(pts: Point[], obstacles: Rect[], pad = 6): Rect[] {
  const hits: Rect[] = [];
  for (const obs of obstacles) {
    let hit = false;
    for (let i = 0; i < pts.length - 1; i++) {
      if (segmentHitsRect(pts[i], pts[i + 1], obs, pad)) {
        hit = true;
        break;
      }
    }
    if (hit) hits.push(obs);
  }
  return hits;
}

function evalCubicBezier(p0: Point, p1: Point, p2: Point, p3: Point, t: number): Point {
  const mt = 1 - t;
  return {
    x:
      mt * mt * mt * p0.x +
      3 * mt * mt * t * p1.x +
      3 * mt * t * t * p2.x +
      t * t * t * p3.x,
    y:
      mt * mt * mt * p0.y +
      3 * mt * mt * t * p1.y +
      3 * mt * t * t * p2.y +
      t * t * t * p3.y,
  };
}

function bezierHitsObstacles(pts: Point[], obstacles: Rect[], pad = 8): Rect[] {
  if (pts.length !== 4) return [];
  const [p0, p1, p2, p3] = pts;
  const hits: Rect[] = [];
  for (const obs of obstacles) {
    const rx1 = obs.x - pad;
    const ry1 = obs.y - pad;
    const rx2 = obs.x + obs.width + pad;
    const ry2 = obs.y + obs.height + pad;
    for (let k = 1; k < 32; k++) {
      const pt = evalCubicBezier(p0, p1, p2, p3, k / 32);
      if (pt.x > rx1 && pt.x < rx2 && pt.y > ry1 && pt.y < ry2) {
        hits.push(obs);
        break;
      }
    }
  }
  return hits;
}

function polylineLength(pts: Point[]): number {
  let len = 0;
  for (let i = 0; i < pts.length - 1; i++) {
    len += Math.hypot(pts[i + 1].x - pts[i].x, pts[i + 1].y - pts[i].y);
  }
  return len;
}

function sampleEdgePath(edge: PositionedEdge, samples = 24): Point[] {
  const pts = edge.points;
  if (edge.spec.curve === 'curved' && pts.length === 4) {
    const out: Point[] = [];
    for (let i = 0; i <= samples; i++) {
      out.push(evalCubicBezier(pts[0], pts[1], pts[2], pts[3], i / samples));
    }
    return out;
  }
  return pts;
}

export function edgeCrossesRect(edge: PositionedEdge, rect: Rect): boolean {
  return polylineHitsObstacles(sampleEdgePath(edge), [rect], 0).length > 0;
}

/**
 * Finds an obstacle-free orthogonal polyline detour if the naive route intersects any node.
 */
function routeOrthogonalAvoidingObstacles(
  start: Point,
  end: Point,
  fromSide: 'top' | 'bottom' | 'left' | 'right',
  toSide: 'top' | 'bottom' | 'left' | 'right',
  basePoints: Point[],
  obstacles: Rect[],
  allNodes: Rect[],
  railOffset = 0
): Point[] {
  const initialHits = polylineHitsObstacles(basePoints, obstacles, 6);
  if (initialHits.length === 0) return basePoints;

  const stub = 18;
  const n1 = sideNormal(fromSide);
  const n2 = sideNormal(toSide);
  const p1 = { x: start.x + n1.x * stub, y: start.y + n1.y * stub };
  const p2 = { x: end.x + n2.x * stub, y: end.y + n2.y * stub };

  const spanMinX = Math.min(start.x, end.x) - 20;
  const spanMaxX = Math.max(start.x, end.x) + 20;
  const spanMinY = Math.min(start.y, end.y) - 20;
  const spanMaxY = Math.max(start.y, end.y) + 20;

  // Gather nodes in the corridor between start and end
  const inHorizCorridor = obstacles.filter(
    (o) => o.x + o.width >= spanMinX && o.x <= spanMaxX
  );
  const inVertCorridor = obstacles.filter(
    (o) => o.y + o.height >= spanMinY && o.y <= spanMaxY
  );

  const globalMinY = Math.min(...allNodes.map((n) => n.y));
  const globalMaxY = Math.max(...allNodes.map((n) => n.y + n.height));
  const globalMinX = Math.min(...allNodes.map((n) => n.x));
  const globalMaxX = Math.max(...allNodes.map((n) => n.x + n.width));

  const corrMinY =
    inHorizCorridor.length > 0 ? Math.min(...inHorizCorridor.map((o) => o.y)) : globalMinY;
  const corrMaxY =
    inHorizCorridor.length > 0
      ? Math.max(...inHorizCorridor.map((o) => o.y + o.height))
      : globalMaxY;
  const corrMinX =
    inVertCorridor.length > 0 ? Math.min(...inVertCorridor.map((o) => o.x)) : globalMinX;
  const corrMaxX =
    inVertCorridor.length > 0
      ? Math.max(...inVertCorridor.map((o) => o.x + o.width))
      : globalMaxX;

  const clear = 20 + railOffset;
  const candidates: Point[][] = [
    // Detour over corridor top
    simplifyOrthogonal([
      start,
      p1,
      { x: p1.x, y: corrMinY - clear },
      { x: p2.x, y: corrMinY - clear },
      p2,
      end,
    ]),
    // Detour under corridor bottom
    simplifyOrthogonal([
      start,
      p1,
      { x: p1.x, y: corrMaxY + clear },
      { x: p2.x, y: corrMaxY + clear },
      p2,
      end,
    ]),
    // Detour over global top
    simplifyOrthogonal([
      start,
      p1,
      { x: p1.x, y: globalMinY - clear - 10 },
      { x: p2.x, y: globalMinY - clear - 10 },
      p2,
      end,
    ]),
    // Detour under global bottom
    simplifyOrthogonal([
      start,
      p1,
      { x: p1.x, y: globalMaxY + clear + 10 },
      { x: p2.x, y: globalMaxY + clear + 10 },
      p2,
      end,
    ]),
    // Detour around corridor left
    simplifyOrthogonal([
      start,
      p1,
      { x: corrMinX - clear, y: p1.y },
      { x: corrMinX - clear, y: p2.y },
      p2,
      end,
    ]),
    // Detour around corridor right
    simplifyOrthogonal([
      start,
      p1,
      { x: corrMaxX + clear, y: p1.y },
      { x: corrMaxX + clear, y: p2.y },
      p2,
      end,
    ]),
    // Direct L-bends through alternative corners
    simplifyOrthogonal([start, { x: start.x, y: end.y }, end]),
    simplifyOrthogonal([start, { x: end.x, y: start.y }, end]),
  ];

  // Pick shortest candidate with zero obstacle hits (or fewest hits if unavoidable)
  let best = basePoints;
  let bestHits = initialHits.length;
  let bestLen = Infinity;

  for (const cand of candidates) {
    const hits = polylineHitsObstacles(cand, obstacles, 6).length;
    const len = polylineLength(cand);
    if (hits < bestHits || (hits === bestHits && len < bestLen)) {
      best = cand;
      bestHits = hits;
      bestLen = len;
    }
  }

  return best;
}

/**
 * Routes a curved skip/residual Bezier edge and pushes its control points strictly clear
 * of all intermediate obstacle nodes so the arc NEVER cuts through a box.
 */
function routeCurvedAvoidingObstacles(
  start: Point,
  end: Point,
  fromSide: 'top' | 'bottom' | 'left' | 'right',
  toSide: 'top' | 'bottom' | 'left' | 'right',
  arc: number | undefined,
  obstacles: Rect[]
): Point[] {
  const n1 = sideNormal(fromSide);
  const n2 = sideNormal(toSide);
  const dist = Math.hypot(end.x - start.x, end.y - start.y);
  const handle = Math.max(28, Math.min(110, dist * 0.38));

  const isMostlyHorizontal = Math.abs(end.x - start.x) >= Math.abs(end.y - start.y);

  const makeCurve = (bow: number | undefined): Point[] => {
    if (bow && bow !== 0) {
      if (isMostlyHorizontal) {
        const baseY = bow < 0 ? Math.min(start.y, end.y) : Math.max(start.y, end.y);
        const targetY = baseY + bow;
        return [
          start,
          { x: start.x + (end.x - start.x) * 0.22, y: targetY },
          { x: start.x + (end.x - start.x) * 0.78, y: targetY },
          end,
        ];
      } else {
        const baseX = bow < 0 ? Math.min(start.x, end.x) : Math.max(start.x, end.x);
        const targetX = baseX + bow;
        return [
          start,
          { x: targetX, y: start.y + (end.y - start.y) * 0.22 },
          { x: targetX, y: start.y + (end.y - start.y) * 0.78 },
          end,
        ];
      }
    }
    return [
      start,
      { x: start.x + n1.x * handle, y: start.y + n1.y * handle },
      { x: end.x + n2.x * handle, y: end.y + n2.y * handle },
      end,
    ];
  };

  let pts = makeCurve(arc);
  let hits = bezierHitsObstacles(pts, obstacles, 10);
  if (hits.length === 0) return pts;

  // Determine sweep direction (prefer requested arc sign, or bottom/right clearance)
  const dirSign =
    arc && arc !== 0
      ? Math.sign(arc)
      : fromSide === 'top' || toSide === 'top'
        ? -1
        : 1;

  // Expand curve strictly beyond all hit obstacle boxes (up to 6 iterations)
  let currentBow = arc && arc !== 0 ? arc : dirSign * 56;
  for (let iter = 0; iter < 6 && hits.length > 0; iter++) {
    if (isMostlyHorizontal) {
      const baseY = dirSign < 0 ? Math.min(start.y, end.y) : Math.max(start.y, end.y);
      const extremeY =
        dirSign < 0
          ? Math.min(...hits.map((h) => h.y)) - 34
          : Math.max(...hits.map((h) => h.y + h.height)) + 34;
      const neededBow = (extremeY - baseY) * 1.28;
      currentBow =
        dirSign < 0 ? Math.min(currentBow - 28, neededBow) : Math.max(currentBow + 28, neededBow);
    } else {
      const baseX = dirSign < 0 ? Math.min(start.x, end.x) : Math.max(start.x, end.x);
      const extremeX =
        dirSign < 0
          ? Math.min(...hits.map((h) => h.x)) - 34
          : Math.max(...hits.map((h) => h.x + h.width)) + 34;
      const neededBow = (extremeX - baseX) * 1.28;
      currentBow =
        dirSign < 0 ? Math.min(currentBow - 28, neededBow) : Math.max(currentBow + 28, neededBow);
    }
    pts = makeCurve(currentBow);
    hits = bezierHitsObstacles(pts, obstacles, 10);
  }

  return pts;
}

/** Moves an anchor from the bounding box onto the drawn outline of non-rectangular shapes. */
function snapToShapeBoundary(
  pt: Point,
  node: PositionedNode | undefined,
  side: 'top' | 'bottom' | 'left' | 'right'
): Point {
  const shape = node?.spec.shape;
  if (!node || (shape !== 'diamond' && shape !== 'circle' && shape !== 'pill')) return pt;
  const cx = node.x + node.width / 2;
  const cy = node.y + node.height / 2;
  const hw = node.width / 2;
  const hh = node.height / 2;
  const horizontal = side === 'left' || side === 'right';
  const sign = side === 'left' || side === 'top' ? -1 : 1;
  // Offset from the center along the side, and the outline's reach at that offset
  const off = horizontal ? pt.y - cy : pt.x - cx;
  let reach: number;

  if (shape === 'diamond') {
    const frac = Math.min(0.95, Math.abs(off) / Math.max(1, horizontal ? hh : hw));
    reach = (horizontal ? hw : hh) * (1 - frac);
  } else if (shape === 'circle') {
    const r = Math.min(hw, hh);
    reach = Math.sqrt(Math.max(0, r * r - Math.min(off * off, r * r * 0.9)));
  } else {
    // Drawn as a rect with rx = height / 2, which SVG clamps to width / 2
    const rx = Math.min(hw, hh);
    const intoCap = horizontal ? Math.abs(off) : Math.max(0, Math.abs(off) - (hw - rx));
    const capR = horizontal ? hh : rx;
    const curve = Math.sqrt(Math.max(0, 1 - Math.min(0.95, (intoCap / Math.max(1, capR)) ** 2)));
    reach = horizontal ? hw - rx + rx * curve : hh * curve;
  }

  return horizontal ? { x: cx + sign * reach, y: pt.y } : { x: pt.x, y: cy + sign * reach };
}

/**
 * The part of an edge's own endpoint that the edge must not cut through. Shrunk so that
 * leaving from the outline is fine but doubling back across the box is not.
 */
function endpointCore(rect: Rect, shape?: string): Rect {
  const rounded = shape === 'diamond' || shape === 'circle' || shape === 'pill';
  const mx = rounded ? rect.width * 0.3 : Math.min(14, rect.width * 0.3);
  const my = rounded ? rect.height * 0.3 : Math.min(14, rect.height * 0.3);
  return {
    x: rect.x + mx,
    y: rect.y + my,
    width: rect.width - mx * 2,
    height: rect.height - my * 2,
  };
}

function routeSelfLoop(
  rect: Rect,
  node: PositionedNode | undefined,
  side: 'top' | 'bottom' | 'left' | 'right'
): Point[] {
  const horizontal = side === 'left' || side === 'right';
  const half = Math.min(18, (horizontal ? rect.height : rect.width) * 0.25);
  const n = sideNormal(side);
  const a = snapToShapeBoundary(anchorPoint(rect, side, -half), node, side);
  const b = snapToShapeBoundary(anchorPoint(rect, side, half), node, side);
  const outer = anchorPoint(rect, side);
  const lift = (p: Point): Point =>
    horizontal ? { x: outer.x + n.x * 26, y: p.y } : { x: p.x, y: outer.y + n.y * 26 };
  return [a, lift(a), lift(b), b];
}

function pointNearRectBoundary(
  pt: Point,
  rect: Rect,
  tol = 8,
  shape?: string
): boolean {
  const inX = pt.x >= rect.x - tol && pt.x <= rect.x + rect.width + tol;
  const inY = pt.y >= rect.y - tol && pt.y <= rect.y + rect.height + tol;
  if (!inX || !inY) return false;
  if (shape === 'diamond') {
    const cx = rect.x + rect.width / 2;
    const cy = rect.y + rect.height / 2;
    const norm =
      Math.abs(pt.x - cx) / Math.max(1, rect.width / 2) +
      Math.abs(pt.y - cy) / Math.max(1, rect.height / 2);
    return Math.abs(norm - 1) <= 0.22;
  }
  if (shape === 'circle') {
    const r = Math.min(rect.width, rect.height) / 2;
    const d = Math.hypot(pt.x - (rect.x + rect.width / 2), pt.y - (rect.y + rect.height / 2));
    return Math.abs(d - r) <= tol;
  }
  const dEdge = Math.min(
    Math.abs(pt.x - rect.x),
    Math.abs(pt.x - (rect.x + rect.width)),
    Math.abs(pt.y - rect.y),
    Math.abs(pt.y - (rect.y + rect.height))
  );
  return dEdge <= tol;
}

function inferSideFromPoint(pt: Point, rect: Rect): 'top' | 'bottom' | 'left' | 'right' {
  const dLeft = Math.abs(pt.x - rect.x);
  const dRight = Math.abs(pt.x - (rect.x + rect.width));
  const dTop = Math.abs(pt.y - rect.y);
  const dBottom = Math.abs(pt.y - (rect.y + rect.height));
  const m = Math.min(dLeft, dRight, dTop, dBottom);
  if (m === dLeft) return 'left';
  if (m === dRight) return 'right';
  if (m === dTop) return 'top';
  return 'bottom';
}

function routeAllEdges(
  spec: DiagramSpec,
  allNodes: PositionedNode[],
  _allGroups: PositionedGroup[],
  nodeMap: Map<string, PositionedNode>,
  groupMap: Map<string, PositionedGroup>,
  elkEdgePaths: Map<number, Point[]>
): PositionedEdge[] {
  interface ResolvedEdge {
    index: number;
    spec: DiagramSpec['edges'][number];
    fromRect: Rect;
    toRect: Rect;
    fromSide: 'top' | 'bottom' | 'left' | 'right';
    toSide: 'top' | 'bottom' | 'left' | 'right';
    fromManual: boolean;
    toManual: boolean;
  }

  const resolved: ResolvedEdge[] = [];
  const portGroups = new Map<string, number[]>();

  spec.edges.forEach((e, index) => {
    const fromRect = getTargetRect(e.from, nodeMap, groupMap);
    const toRect = getTargetRect(e.to, nodeMap, groupMap);
    if (!fromRect || !toRect) return;

    const isSelfLoop = e.from === e.to;
    const loopSide = spec.direction === 'LR' || spec.direction === 'RL' ? 'top' : 'right';
    const { fromSide, toSide } = pickSides(
      fromRect,
      toRect,
      spec.direction,
      isSelfLoop && (e.fromSide ?? 'auto') === 'auto' ? loopSide : (e.fromSide ?? 'auto'),
      e.toSide ?? 'auto'
    );

    const rIdx = resolved.length;
    resolved.push({
      index,
      spec: e,
      fromRect,
      toRect,
      fromSide,
      toSide,
      fromManual: Boolean(nodeMap.get(e.from)?.isManual),
      toManual: Boolean(nodeMap.get(e.to)?.isManual),
    });
    if (isSelfLoop) return; // routed on its own, does not compete for port slots

    const outKey = `out:${e.from}:${fromSide}`;
    const inKey = `in:${e.to}:${toSide}`;
    if (!portGroups.has(outKey)) portGroups.set(outKey, []);
    if (!portGroups.has(inKey)) portGroups.set(inKey, []);
    portGroups.get(outKey)!.push(rIdx);
    portGroups.get(inKey)!.push(rIdx);
  });

  // Sort fan-out / fan-in ports spatially to eliminate unnecessary crossings
  for (const [key, list] of portGroups.entries()) {
    if (list.length <= 1) continue;
    const isOut = key.startsWith('out:');
    const side = key.split(':')[2] as 'top' | 'bottom' | 'left' | 'right';
    const isHorizEdgeSide = side === 'top' || side === 'bottom';

    list.sort((a, b) => {
      const ra = resolved[a];
      const rb = resolved[b];
      const otherA = isOut ? ra.toRect : ra.fromRect;
      const otherB = isOut ? rb.toRect : rb.fromRect;
      return isHorizEdgeSide
        ? otherA.x + otherA.width / 2 - (otherB.x + otherB.width / 2)
        : otherA.y + otherA.height / 2 - (otherB.y + otherB.height / 2);
    });
  }

  function getSlotOffset(
    key: string,
    rIdx: number,
    rect: Rect,
    side: 'top' | 'bottom' | 'left' | 'right'
  ): number {
    const list = portGroups.get(key);
    if (!list || list.length <= 1) return 0;
    const idx = list.indexOf(rIdx);
    const span = side === 'top' || side === 'bottom' ? rect.width : rect.height;
    const maxSpread = Math.min(span * 0.56, (list.length - 1) * 14);
    const step = maxSpread / (list.length - 1);
    return -maxSpread / 2 + idx * step;
  }

  let detourCounter = 0;

  return resolved.map((r, rIdx) => {
    if (r.spec.from === r.spec.to) {
      return {
        index: r.index,
        id: r.spec.id ?? `edge_${r.index}`,
        spec: r.spec,
        points: routeSelfLoop(r.fromRect, nodeMap.get(r.spec.from), r.fromSide),
        fromSide: r.fromSide,
        toSide: r.fromSide,
      };
    }

    const obstacles: Rect[] = allNodes.filter(
      (n) => n.spec.id !== r.spec.from && n.spec.id !== r.spec.to
    );
    const routeObstacles = [...obstacles];
    for (const id of [r.spec.from, r.spec.to]) {
      const own = nodeMap.get(id);
      if (own) routeObstacles.push(endpointCore(own, own.spec.shape));
    }

    const canUseElkRoute =
      (r.spec.curve ?? 'orthogonal') === 'orthogonal' &&
      !r.spec.arc &&
      r.spec.fromSide === 'auto' &&
      r.spec.toSide === 'auto' &&
      !r.fromManual &&
      !r.toManual &&
      elkEdgePaths.has(r.index);

    if (canUseElkRoute) {
      const elkPts = elkEdgePaths.get(r.index)!;
      // Validate ELK route is tightly anchored to both endpoint boundaries AND obstacle-free
      const anchoredStart = elkPts.length >= 2 && pointNearRectBoundary(elkPts[0], r.fromRect, 8);
      const anchoredEnd =
        elkPts.length >= 2 && pointNearRectBoundary(elkPts[elkPts.length - 1], r.toRect, 8);
      if (anchoredStart && anchoredEnd && polylineHitsObstacles(elkPts, obstacles, 4).length === 0) {
        const fSide = inferSideFromPoint(elkPts[0], r.fromRect);
        const tSide = inferSideFromPoint(elkPts[elkPts.length - 1], r.toRect);
        const snapped = elkPts.map((pt, idx) => {
          if (idx === 0) return snapToShapeBoundary(pt, nodeMap.get(r.spec.from), fSide);
          if (idx === elkPts.length - 1)
            return snapToShapeBoundary(pt, nodeMap.get(r.spec.to), tSide);
          return pt;
        });
        return {
          index: r.index,
          id: r.spec.id ?? `edge_${r.index}`,
          spec: r.spec,
          points: snapped,
          fromSide: fSide,
          toSide: tSide,
        };
      }
    }

    const outKey = `out:${r.spec.from}:${r.fromSide}`;
    const inKey = `in:${r.spec.to}:${r.toSide}`;

    const start = snapToShapeBoundary(
      anchorPoint(
        r.fromRect,
        r.fromSide,
        getSlotOffset(outKey, rIdx, r.fromRect, r.fromSide)
      ),
      nodeMap.get(r.spec.from),
      r.fromSide
    );
    const end = snapToShapeBoundary(
      anchorPoint(
        r.toRect,
        r.toSide,
        getSlotOffset(inKey, rIdx, r.toRect, r.toSide)
      ),
      nodeMap.get(r.spec.to),
      r.toSide
    );

    let points: Point[];
    const curve = r.spec.curve ?? 'orthogonal';
    if (curve === 'curved') {
      points = routeCurvedAvoidingObstacles(
        start,
        end,
        r.fromSide,
        r.toSide,
        r.spec.arc,
        routeObstacles
      );
    } else if (curve === 'straight') {
      const straightPts = [start, end];
      points =
        polylineHitsObstacles(straightPts, routeObstacles, 6).length > 0
          ? routeOrthogonalAvoidingObstacles(
              start,
              end,
              r.fromSide,
              r.toSide,
              buildOrthogonalBase(start, end, r.fromSide, r.toSide, r.spec.arc),
              routeObstacles,
              allNodes,
              (detourCounter++ % 3) * 10
            )
          : straightPts;
    } else {
      const base = buildOrthogonalBase(start, end, r.fromSide, r.toSide, r.spec.arc);
      points = routeOrthogonalAvoidingObstacles(
        start,
        end,
        r.fromSide,
        r.toSide,
        base,
        routeObstacles,
        allNodes,
        (detourCounter++ % 3) * 10
      );
    }

    return {
      index: r.index,
      id: r.spec.id ?? `edge_${r.index}`,
      spec: r.spec,
      points,
      fromSide: r.fromSide,
      toSide: r.toSide,
    };
  });
}

function buildOrthogonalBase(
  start: Point,
  end: Point,
  fromSide: 'top' | 'bottom' | 'left' | 'right',
  toSide: 'top' | 'bottom' | 'left' | 'right',
  arc?: number
): Point[] {
  const stub = 18;
  const n1 = sideNormal(fromSide);
  const n2 = sideNormal(toSide);
  const p1 = { x: start.x + n1.x * stub, y: start.y + n1.y * stub };
  const p2 = { x: end.x + n2.x * stub, y: end.y + n2.y * stub };

  const fromHoriz = fromSide === 'left' || fromSide === 'right';
  const toHoriz = toSide === 'left' || toSide === 'right';

  if (arc && arc !== 0) {
    const isMostlyHorizontal = Math.abs(end.x - start.x) >= Math.abs(end.y - start.y);
    if (isMostlyHorizontal) {
      const railY = arc < 0 ? Math.min(start.y, end.y) + arc : Math.max(start.y, end.y) + arc;
      return simplifyOrthogonal([start, { x: start.x, y: railY }, { x: end.x, y: railY }, end]);
    } else {
      const railX = arc < 0 ? Math.min(start.x, end.x) + arc : Math.max(start.x, end.x) + arc;
      return simplifyOrthogonal([start, { x: railX, y: start.y }, { x: railX, y: end.y }, end]);
    }
  }

  if (fromHoriz && toHoriz) {
    const goingForward =
      (fromSide === 'right' && toSide === 'left' && p1.x <= p2.x) ||
      (fromSide === 'left' && toSide === 'right' && p1.x >= p2.x);
    if (goingForward) {
      if (Math.abs(start.y - end.y) < 1.5) return [start, end];
      const midX = (p1.x + p2.x) / 2;
      return simplifyOrthogonal([start, { x: midX, y: start.y }, { x: midX, y: end.y }, end]);
    }
    const midY = (start.y + end.y) / 2;
    return simplifyOrthogonal([
      start,
      p1,
      { x: p1.x, y: midY },
      { x: p2.x, y: midY },
      p2,
      end,
    ]);
  }

  if (!fromHoriz && !toHoriz) {
    const goingForward =
      (fromSide === 'bottom' && toSide === 'top' && p1.y <= p2.y) ||
      (fromSide === 'top' && toSide === 'bottom' && p1.y >= p2.y);
    if (goingForward) {
      if (Math.abs(start.x - end.x) < 1.5) return [start, end];
      const midY = (p1.y + p2.y) / 2;
      return simplifyOrthogonal([start, { x: start.x, y: midY }, { x: end.x, y: midY }, end]);
    }
    const midX = (start.x + end.x) / 2;
    return simplifyOrthogonal([
      start,
      p1,
      { x: midX, y: p1.y },
      { x: midX, y: p2.y },
      p2,
      end,
    ]);
  }

  if (fromHoriz) {
    return simplifyOrthogonal([start, { x: end.x, y: start.y }, end]);
  }
  return simplifyOrthogonal([start, { x: start.x, y: end.y }, end]);
}

function simplifyOrthogonal(pts: Point[]): Point[] {
  const dedup: Point[] = [];
  for (const pt of pts) {
    const prev = dedup[dedup.length - 1];
    if (!prev || Math.hypot(pt.x - prev.x, pt.y - prev.y) > 0.5) {
      dedup.push(pt);
    }
  }
  if (dedup.length <= 2) return dedup;

  const clean: Point[] = [dedup[0]];
  for (let i = 1; i < dedup.length - 1; i++) {
    const a = clean[clean.length - 1];
    const b = dedup[i];
    const c = dedup[i + 1];
    const collinearX = Math.abs(a.x - b.x) < 0.5 && Math.abs(b.x - c.x) < 0.5;
    const collinearY = Math.abs(a.y - b.y) < 0.5 && Math.abs(b.y - c.y) < 0.5;
    if (!collinearX && !collinearY) {
      clean.push(b);
    }
  }
  clean.push(dedup[dedup.length - 1]);
  return clean;
}

/**
 * Places every edge label pill at a clean candidate point along its edge with
 * ZERO collision against nodes, group title bars, and previously placed edge labels.
 */
function placeAllEdgeLabels(
  edges: PositionedEdge[],
  nodes: PositionedNode[],
  groups: PositionedGroup[]
): void {
  const placedLabels: Rect[] = [];

  // Group header label regions to avoid covering group titles
  const groupHeaders: Rect[] = groups.map((g) => ({
    x: g.x + 4,
    y: g.y + 4,
    width: Math.min(g.width - 8, Math.max(90, measureRichLine(g.spec.label, 11.5, true).width + 20)),
    height: 24,
  }));

  for (const edge of edges) {
    if (!edge.spec.label) continue;
    const { width: bw, height: bh } = measureEdgeLabelBox(edge.spec.label);
    const candidates: Array<{ cx: number; cy: number; penalty: number }> = [];

    if (edge.spec.from === edge.spec.to && edge.points.length === 4) {
      // Sit just outside the loop: it is too small to carry a label on its own stroke
      const [, a, b] = edge.points;
      const n = sideNormal(edge.fromSide);
      candidates.push({
        cx: (a.x + b.x) / 2 + n.x * (bw / 2 + 4),
        cy: (a.y + b.y) / 2 + n.y * (bh / 2 + 4),
        penalty: 0,
      });
    } else if (edge.spec.curve === 'curved' && edge.points.length === 4) {
      const [p0, p1, p2, p3] = edge.points;
      const tVals = [0.5, 0.42, 0.58, 0.34, 0.66, 0.25, 0.75];
      const offsets = [0, -16, 16, -28, 28];
      for (const t of tVals) {
        const pt = evalCubicBezier(p0, p1, p2, p3, t);
        for (const off of offsets) {
          candidates.push({
            cx: pt.x,
            cy: pt.y + off,
            penalty: Math.abs(t - 0.5) * 40 + Math.abs(off) * 1.4,
          });
        }
      }
    } else {
      // Collect segments sorted by length descending
      const segs: Array<{ a: Point; b: Point; len: number; idx: number }> = [];
      for (let i = 0; i < edge.points.length - 1; i++) {
        const a = edge.points[i];
        const b = edge.points[i + 1];
        const len = Math.hypot(b.x - a.x, b.y - a.y);
        if (len > 2) segs.push({ a, b, len, idx: i });
      }
      segs.sort((x, y) => y.len - x.len);

      const tVals = [0.5, 0.4, 0.6, 0.3, 0.7];
      for (let sRank = 0; sRank < segs.length; sRank++) {
        const seg = segs[sRank];
        const dx = seg.b.x - seg.a.x;
        const dy = seg.b.y - seg.a.y;
        const nx = -dy / seg.len;
        const ny = dx / seg.len;
        const offsets = [0, -(bh / 2 + 7), bh / 2 + 7, -(bh + 10), bh + 10];

        for (const t of tVals) {
          const bx = seg.a.x + dx * t;
          const by = seg.a.y + dy * t;
          for (const off of offsets) {
            candidates.push({
              cx: bx + nx * off,
              cy: by + ny * off,
              penalty: sRank * 18 + Math.abs(t - 0.5) * 35 + Math.abs(off) * 1.2,
            });
          }
        }
      }
    }

    const otherPaths = edges.filter((o) => o !== edge).map((o) => sampleEdgePath(o));
    let bestRect: Rect | null = null;
    let bestScore = Infinity;

    for (const c of candidates) {
      const rect: Rect = {
        x: Math.round(c.cx - bw / 2),
        y: Math.round(c.cy - bh / 2),
        width: bw,
        height: bh,
      };

      let collisionCost = 0;
      for (const n of nodes) {
        if (rectsOverlap(rect, n, 4)) collisionCost += 1000;
      }
      for (const pl of placedLabels) {
        if (rectsOverlap(rect, pl, 4)) collisionCost += 800;
      }
      for (const gh of groupHeaders) {
        if (rectsOverlap(rect, gh, 2)) collisionCost += 250;
      }
      // Prefer spots that do not hide another edge or suggest the label belongs to it
      for (const path of otherPaths) {
        if (polylineHitsObstacles(path, [rect], 1).length > 0) collisionCost += 45;
      }

      const totalScore = collisionCost + c.penalty;
      if (totalScore < bestScore) {
        bestScore = totalScore;
        bestRect = rect;
        if (collisionCost === 0 && c.penalty === 0) break;
      }
    }

    if (bestRect) {
      edge.labelBox = bestRect;
      placedLabels.push(bestRect);
    }
  }
}

export interface LayoutCollisionReport {
  /** Unrelated groups overlapping, or nodes sitting inside a group they do not belong to. */
  groupOverlaps: string[];
  nodeOverlaps: string[];
  edgeNodeIntersections: string[];
  detachedEdges: string[];
  labelNodeOverlaps: string[];
  labelLabelOverlaps: string[];
  clippedLabels: string[];
  totalIssues: number;
}

/**
 * Audits a computed DiagramLayout for geometric overlaps (nodes, edges, labels, clipping, anchoring).
 * Used by both the automated test suite and the PaperFig compiler/RLVR quality scorer.
 */
export function auditLayoutCollisions(layout: DiagramLayout): LayoutCollisionReport {
  if (layout.panels) {
    const groupOverlaps: string[] = [];
    const nodeOverlaps: string[] = [];
    const edgeNodeIntersections: string[] = [];
    const detachedEdges: string[] = [];
    const labelNodeOverlaps: string[] = [];
    const labelLabelOverlaps: string[] = [];
    const clippedLabels: string[] = [];

    const panels = layout.panels.panels;
    for (let i = 0; i < panels.length; i++) {
      for (let j = i + 1; j < panels.length; j++) {
        if (rectsOverlap(panels[i], panels[j], 0)) {
          groupOverlaps.push(`panel ${panels[i].id}<>${panels[j].id}`);
        }
      }
      if (
        panels[i].x < 0 ||
        panels[i].y < 0 ||
        panels[i].x + panels[i].width > layout.width ||
        panels[i].y + panels[i].height > layout.height
      ) {
        clippedLabels.push(`panel ${panels[i].id} out of bounds`);
      }
      const sub = auditLayoutCollisions(panels[i].layout);
      const tag = `[${panels[i].badge || panels[i].id}] `;
      for (const x of sub.groupOverlaps) groupOverlaps.push(`${tag}${x}`);
      for (const x of sub.nodeOverlaps) nodeOverlaps.push(`${tag}${x}`);
      for (const x of sub.edgeNodeIntersections) edgeNodeIntersections.push(`${tag}${x}`);
      for (const x of sub.detachedEdges) detachedEdges.push(`${tag}${x}`);
      for (const x of sub.labelNodeOverlaps) labelNodeOverlaps.push(`${tag}${x}`);
      for (const x of sub.labelLabelOverlaps) labelLabelOverlaps.push(`${tag}${x}`);
      for (const x of sub.clippedLabels) clippedLabels.push(`${tag}${x}`);
    }

    const totalIssues =
      groupOverlaps.length +
      nodeOverlaps.length +
      edgeNodeIntersections.length +
      detachedEdges.length +
      labelNodeOverlaps.length +
      labelLabelOverlaps.length +
      clippedLabels.length;

    return {
      groupOverlaps,
      nodeOverlaps,
      edgeNodeIntersections,
      detachedEdges,
      labelNodeOverlaps,
      labelLabelOverlaps,
      clippedLabels,
      totalIssues,
    };
  }

  const nodeOverlaps: string[] = [];
  const edgeNodeIntersections: string[] = [];
  const detachedEdges: string[] = [];
  const labelNodeOverlaps: string[] = [];
  const labelLabelOverlaps: string[] = [];
  const clippedLabels: string[] = [];

  for (let i = 0; i < layout.nodes.length; i++) {
    for (let j = i + 1; j < layout.nodes.length; j++) {
      if (rectsOverlap(layout.nodes[i], layout.nodes[j], 2)) {
        nodeOverlaps.push(`${layout.nodes[i].spec.id}<>${layout.nodes[j].spec.id}`);
      }
    }
  }

  const groupOverlaps: string[] = [];
  const ancestorsOf = (groupId?: string): Set<string> => {
    const out = new Set<string>();
    let curr = groupId;
    while (curr && layout.groupMap.has(curr) && !out.has(curr)) {
      out.add(curr);
      curr = layout.groupMap.get(curr)!.spec.parent;
    }
    return out;
  };
  layout.groups.forEach((g, i) => {
    for (const other of layout.groups.slice(i + 1)) {
      const related =
        ancestorsOf(g.spec.id).has(other.spec.id) || ancestorsOf(other.spec.id).has(g.spec.id);
      if (!related && rectsOverlap(g, other)) groupOverlaps.push(`${g.spec.id}<>${other.spec.id}`);
    }
    for (const n of layout.nodes) {
      if (!ancestorsOf(n.spec.group).has(g.spec.id) && rectsOverlap(g, n)) {
        groupOverlaps.push(`${n.spec.id} inside ${g.spec.id}`);
      }
    }
  });

  const labelRects: Array<{ label: string; rect: Rect }> = [];
  for (const edge of layout.edges) {
    const fromNode = layout.nodeMap.get(edge.spec.from);
    const toNode = layout.nodeMap.get(edge.spec.to);
    const fromRect = fromNode ?? layout.groupMap.get(edge.spec.from);
    const toRect = toNode ?? layout.groupMap.get(edge.spec.to);
    if (
      fromRect &&
      edge.points.length >= 2 &&
      !pointNearRectBoundary(edge.points[0], fromRect, 10, fromNode?.spec.shape)
    ) {
      detachedEdges.push(`${edge.spec.from}->${edge.spec.to} (start detached)`);
    }
    if (
      toRect &&
      edge.points.length >= 2 &&
      !pointNearRectBoundary(edge.points[edge.points.length - 1], toRect, 10, toNode?.spec.shape)
    ) {
      detachedEdges.push(`${edge.spec.from}->${edge.spec.to} (end detached)`);
    }

    const obstacles: Array<Rect & { spec: { id: string } }> = layout.nodes.filter(
      (n) => n.spec.id !== edge.spec.from && n.spec.id !== edge.spec.to
    );
    if (fromNode) obstacles.push({ ...endpointCore(fromNode, fromNode.spec.shape), spec: fromNode.spec });
    if (toNode) obstacles.push({ ...endpointCore(toNode, toNode.spec.shape), spec: toNode.spec });

    const hits =
      edge.spec.curve === 'curved' && edge.points.length === 4
        ? bezierHitsObstacles(edge.points, obstacles, 2)
        : polylineHitsObstacles(edge.points, obstacles, 2);

    for (const h of hits) {
      const hitNode = obstacles.find((o) => o === h);
      edgeNodeIntersections.push(
        `${edge.spec.from}->${edge.spec.to} hits ${hitNode?.spec.id ?? 'node'}`
      );
    }

    if (edge.labelBox) {
      const lrect = edge.labelBox;
      for (const n of layout.nodes) {
        if (rectsOverlap(lrect, n, 1)) {
          labelNodeOverlaps.push(
            `${edge.spec.from}->${edge.spec.to}(${edge.spec.label}) hits ${n.spec.id}`
          );
        }
      }
      for (const prev of labelRects) {
        if (rectsOverlap(lrect, prev.rect, 1)) {
          labelLabelOverlaps.push(`${edge.spec.label}<>${prev.label}`);
        }
      }
      if (
        lrect.x < 1 ||
        lrect.y < 1 ||
        lrect.x + lrect.width > layout.width - 1 ||
        lrect.y + lrect.height > layout.height - 1
      ) {
        clippedLabels.push(edge.spec.label ?? edge.id);
      }
      labelRects.push({ label: edge.spec.label ?? edge.id, rect: lrect });
    }
  }

  for (const l of layout.plot?.labels ?? []) {
    if (l.x < 0 || l.y < 0 || l.x + l.width > layout.width || l.y + l.height > layout.height)
      clippedLabels.push(l.text);
    if (l.kind !== 'value' && l.kind !== 'point' && l.kind !== 'annotation') continue;
    for (const prev of labelRects) {
      if (rectsOverlap(l, prev.rect)) labelLabelOverlaps.push(`${l.text}<>${prev.label}`);
    }
    labelRects.push({ label: l.text, rect: l });
  }

  const totalIssues =
    groupOverlaps.length +
    nodeOverlaps.length +
    edgeNodeIntersections.length +
    detachedEdges.length +
    labelNodeOverlaps.length +
    labelLabelOverlaps.length +
    clippedLabels.length;

  return {
    groupOverlaps,
    nodeOverlaps,
    edgeNodeIntersections,
    detachedEdges,
    labelNodeOverlaps,
    labelLabelOverlaps,
    clippedLabels,
    totalIssues,
  };
}
