import type { DiagramSpec, EdgeSpec, GroupSpec, NodeSpec, PanelSpec } from '../../core/schema';
import type { StyleAuditReport } from '../types';

const MAX_DETAIL_ITEMS = 3;
const MAX_DETAIL_LENGTH = 52;
const ELLIPSIS_PATTERN = /^(?:\.{3}|…|·\s*·\s*·|\.\.\.\s*\.\.\.)$/;

function truncateDetail(text: string): { value: string; truncated: boolean } {
  const trimmed = text.trim();
  if (trimmed.length <= MAX_DETAIL_LENGTH) {
    return { value: trimmed, truncated: false };
  }
  return {
    value: `${trimmed.slice(0, MAX_DETAIL_LENGTH - 1).trimEnd()}…`,
    truncated: true,
  };
}

function normalizeNode(
  raw: NodeSpec,
  groupIds: Set<string>,
  normalizations: string[],
  violations: string[],
  prefix: string
): NodeSpec {
  const node: NodeSpec = {
    ...raw,
    details: raw.details ? [...raw.details] : undefined,
    strata: raw.strata ? raw.strata.map((s) => ({ ...s })) : undefined,
    table: raw.table
      ? {
          headers: raw.table.headers ? [...raw.table.headers] : undefined,
          rows: raw.table.rows.map((r) => [...r]),
          cellFills: raw.table.cellFills
            ? raw.table.cellFills.map((r) => [...r])
            : undefined,
        }
      : undefined,
  };

  if (node.icon) {
    delete node.icon;
    normalizations.push(`${prefix}Stripped decorative icon from node "${node.id}" (systems-blueprint forbids UI icons).`);
  }

  if (node.tags && node.tags.length > 0) {
    delete node.tags;
    normalizations.push(`${prefix}Stripped rounded pill tags from node "${node.id}".`);
  }

  if (node.badge) {
    delete node.badge;
    normalizations.push(`${prefix}Removed corner badge pill from node "${node.id}" to prevent border overlaps.`);
  }

  // Infer bespoke systems primitives from structured payloads
  if (!node.kind) {
    if (node.strata && node.strata.length > 0) {
      node.kind = 'strata';
      normalizations.push(`${prefix}Promoted node "${node.id}" to kind="strata" based on strata array.`);
    } else if (node.table) {
      node.kind = 'table';
      normalizations.push(`${prefix}Promoted node "${node.id}" to kind="table" based on table payload.`);
    } else if (ELLIPSIS_PATTERN.test(node.label.trim())) {
      node.kind = 'ellipsis';
      normalizations.push(`${prefix}Promoted node "${node.id}" to kind="ellipsis" repeated-instance marker.`);
    }
  }

  // Enforce crisp sharp-cornered hardware geometry (no rounded/pill/note slop)
  if (node.shape === 'rounded' || node.shape === 'pill' || node.shape === 'note') {
    const prev = node.shape;
    node.shape = 'box';
    normalizations.push(`${prefix}Converted node "${node.id}" shape "${prev}" -> "box" (0px sharp hardware corners).`);
  }

  // Cap verbose detail bullet lists for print legibility
  if (node.details && node.details.length > 0) {
    if (node.details.length > MAX_DETAIL_ITEMS) {
      const dropped = node.details.length - MAX_DETAIL_ITEMS;
      node.details = node.details.slice(0, MAX_DETAIL_ITEMS);
      normalizations.push(`${prefix}Capped node "${node.id}" details to ${MAX_DETAIL_ITEMS} items (dropped ${dropped}).`);
    }
    let truncatedAny = false;
    node.details = node.details.map((item) => {
      const res = truncateDetail(item);
      if (res.truncated) truncatedAny = true;
      return res.value;
    });
    if (truncatedAny) {
      normalizations.push(`${prefix}Shortened overly verbose detail line(s) on node "${node.id}" to <= ${MAX_DETAIL_LENGTH} chars.`);
    }
  }

  if (node.group && !groupIds.has(node.group)) {
    violations.push(`${prefix}Node "${node.id}" references unknown group "${node.group}".`);
    delete node.group;
  }

  return node;
}

function normalizeGroup(
  raw: GroupSpec,
  groupIds: Set<string>,
  normalizations: string[],
  violations: string[],
  prefix: string
): GroupSpec {
  const group: GroupSpec = {
    ...raw,
    spanNodes: raw.spanNodes ? [...raw.spanNodes] : undefined,
  };

  if (group.badge) {
    delete group.badge;
    normalizations.push(`${prefix}Removed decorative corner badge from group "${group.id}".`);
  }

  if (group.parent && !groupIds.has(group.parent)) {
    violations.push(`${prefix}Group "${group.id}" references unknown parent group "${group.parent}".`);
    delete group.parent;
  }

  if (group.parent === group.id) {
    violations.push(`${prefix}Group "${group.id}" cannot be its own parent.`);
    delete group.parent;
  }

  if (group.padding !== undefined && group.padding < 14) {
    group.padding = 14;
    normalizations.push(`${prefix}Raised group "${group.id}" padding to minimum 14px for enclosure clarity.`);
  }

  return group;
}

function normalizeEdge(
  raw: EdgeSpec,
  idx: number,
  validIds: Set<string>,
  normalizations: string[],
  violations: string[],
  prefix: string
): EdgeSpec {
  const edge: EdgeSpec = { ...raw };

  if (edge.dashed && edge.style === 'solid') {
    edge.style = 'dashed';
    delete edge.dashed;
    normalizations.push(`${prefix}Normalized legacy dashed=true on edge #${idx} (${edge.from}->${edge.to}) to style="dashed".`);
  } else if (edge.dashed) {
    delete edge.dashed;
  }

  if (edge.curve !== 'orthogonal') {
    const prev = edge.curve;
    edge.curve = 'orthogonal';
    normalizations.push(`${prefix}Enforced curve="orthogonal" (was "${prev}") on edge ${edge.from}->${edge.to} for strict 90° bus routing.`);
  }

  if (!validIds.has(edge.from)) {
    violations.push(`${prefix}Edge #${idx} references unknown source "${edge.from}".`);
  }
  if (!validIds.has(edge.to)) {
    violations.push(`${prefix}Edge #${idx} references unknown target "${edge.to}".`);
  }

  return edge;
}

function normalizeScope(
  scope: {
    cardStyle?: DiagramSpec['cardStyle'];
    groups: GroupSpec[];
    nodes: NodeSpec[];
    edges: EdgeSpec[];
    wireLegend?: DiagramSpec['wireLegend'];
  },
  normalizations: string[],
  violations: string[],
  suggestions: string[],
  prefix: string
): {
  groups: GroupSpec[];
  nodes: NodeSpec[];
  edges: EdgeSpec[];
} {
  if (scope.cardStyle && scope.cardStyle !== 'editorial') {
    normalizations.push(`${prefix}Cleared incompatible cardStyle="${scope.cardStyle}" (systems-blueprint enforces crisp 0px bordered hardware modules).`);
  }

  const groupIds = new Set(scope.groups.map((g) => g.id));
  const groups = scope.groups.map((g) =>
    normalizeGroup(g, groupIds, normalizations, violations, prefix)
  );
  const nodes = scope.nodes.map((n) =>
    normalizeNode(n, groupIds, normalizations, violations, prefix)
  );

  const nodeIds = new Set(nodes.map((n) => n.id));
  for (const g of groups) {
    if (g.spanNodes && g.spanNodes.length > 0) {
      const missing = g.spanNodes.filter((id) => !nodeIds.has(id));
      for (const m of missing) {
        violations.push(`${prefix}Pool group "${g.id}" spanNodes references unknown node "${m}".`);
      }
      g.spanNodes = g.spanNodes.filter((id) => nodeIds.has(id));
    }
  }

  const validIds = new Set<string>([
    ...nodes.map((n) => n.id),
    ...groups.map((g) => g.id),
  ]);
  const edges = scope.edges.map((e, idx) =>
    normalizeEdge(e, idx, validIds, normalizations, violations, prefix)
  );

  // Advisory venue-fidelity suggestions
  if (nodes.length >= 8 && groups.length === 0) {
    suggestions.push(`${prefix}Consider grouping the ${nodes.length} modules into hardware/runtime enclosures (groups) for clearer systems containment hierarchy.`);
  }
  const hasMixedEdgeStyles =
    new Set(edges.map((e) => `${e.style}:${e.role ?? 'neutral'}:${e.arrow}`)).size >= 2;
  if (hasMixedEdgeStyles && (!scope.wireLegend || scope.wireLegend.length === 0)) {
    suggestions.push(`${prefix}Consider declaring an explicit top wireLegend to document data vs. control wire semantics.`);
  }

  return { groups, nodes, edges };
}

/**
 * Provider-invariant deterministic normalizer and style-contract auditor for `systems-blueprint`.
 */
export function normalizeSystemsBlueprintSpec(spec: DiagramSpec): {
  spec: DiagramSpec;
  audit: StyleAuditReport;
} {
  const normalizations: string[] = [];
  const violations: string[] = [];
  const suggestions: string[] = [];

  const cloned: DiagramSpec = {
    ...spec,
    system: 'systems-blueprint',
    wireLegend: spec.wireLegend ? spec.wireLegend.map((w) => ({ ...w })) : undefined,
    tracks: spec.tracks ? spec.tracks.map((t) => ({ ...t })) : undefined,
    panelLayout: spec.panelLayout ? { ...spec.panelLayout } : undefined,
    spacing: spec.spacing ? { ...spec.spacing } : undefined,
    groups: spec.groups ? spec.groups.map((g) => ({ ...g })) : [],
    nodes: spec.nodes ? spec.nodes.map((n) => ({ ...n })) : [],
    edges: spec.edges ? spec.edges.map((e) => ({ ...e })) : [],
  };

  if (cloned.cardStyle && cloned.cardStyle !== 'editorial') {
    normalizations.push(`Cleared cardStyle="${cloned.cardStyle}" to enforce sharp systems-blueprint chrome.`);
    delete cloned.cardStyle;
  }

  if (cloned.panels && cloned.panels.length > 0) {
    cloned.panels = cloned.panels.map((panel: PanelSpec, pIdx: number) => {
      const prefix = `[panel ${panel.id ?? pIdx + 1}] `;
      const nextPanel: PanelSpec = {
        ...panel,
        system: panel.system ?? 'systems-blueprint',
        wireLegend: panel.wireLegend ? panel.wireLegend.map((w) => ({ ...w })) : undefined,
        groups: panel.groups ? panel.groups.map((g) => ({ ...g })) : [],
        nodes: panel.nodes ? panel.nodes.map((n) => ({ ...n })) : [],
        edges: panel.edges ? panel.edges.map((e) => ({ ...e })) : [],
      };
      if (nextPanel.cardStyle && nextPanel.cardStyle !== 'editorial') {
        normalizations.push(`${prefix}Cleared cardStyle="${nextPanel.cardStyle}".`);
        delete nextPanel.cardStyle;
      }
      if (!nextPanel.plot) {
        const res = normalizeScope(
          {
            cardStyle: panel.cardStyle,
            groups: nextPanel.groups,
            nodes: nextPanel.nodes,
            edges: nextPanel.edges,
            wireLegend: nextPanel.wireLegend,
          },
          normalizations,
          violations,
          suggestions,
          prefix
        );
        nextPanel.groups = res.groups;
        nextPanel.nodes = res.nodes;
        nextPanel.edges = res.edges;
      }
      return nextPanel;
    });
  } else if (!cloned.plot) {
    const res = normalizeScope(
      {
        cardStyle: spec.cardStyle,
        groups: cloned.groups,
        nodes: cloned.nodes,
        edges: cloned.edges,
        wireLegend: cloned.wireLegend,
      },
      normalizations,
      violations,
      suggestions,
      ''
    );
    cloned.groups = res.groups;
    cloned.nodes = res.nodes;
    cloned.edges = res.edges;
  }

  return {
    spec: cloned,
    audit: {
      system: 'systems-blueprint',
      normalizations,
      violations,
      suggestions,
    },
  };
}
