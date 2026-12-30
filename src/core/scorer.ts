import { parseDiagramYaml } from './parser';
import { auditLayoutCollisions, layoutDiagram } from './layout';
import { hasMathSyntax } from './math';
import type { DesignSystemId } from './schema';

export interface DiagramQualityScore {
  total: number; // 0..100
  valid: boolean;
  warningsCount: number;
  nodeCount: number;
  edgeCount: number;
  groupCount: number;
  aspectRatio: number;
  hasMath: boolean;
  breakdown: {
    syntax: number;
    integrity: number;
    geometry: number;
    expressiveness: number;
  };
}

/**
 * Deterministic compiler-based quality scorer for PaperFig YAML (`paperfig check`).
 */
export async function scoreDiagramYaml(
  yamlText: string,
  systemOverride?: DesignSystemId
): Promise<DiagramQualityScore> {
  const parsed = parseDiagramYaml(yamlText);
  if (!parsed.ok) {
    return {
      total: 0,
      valid: false,
      warningsCount: 1,
      nodeCount: 0,
      edgeCount: 0,
      groupCount: 0,
      aspectRatio: 0,
      hasMath: false,
      breakdown: { syntax: 0, integrity: 0, geometry: 0, expressiveness: 0 },
    };
  }

  const { spec: parsedSpec, warnings } = parsed;
  const spec = systemOverride ? { ...parsedSpec, system: systemOverride } : parsedSpec;
  const layout = await layoutDiagram(spec);

  const syntax = 30;

  const allNodes = spec.panels?.length ? spec.panels.flatMap((p) => p.nodes) : spec.nodes;
  const allGroups = spec.panels?.length ? spec.panels.flatMap((p) => p.groups) : spec.groups;
  const allEdges = spec.panels?.length ? spec.panels.flatMap((p) => p.edges) : spec.edges;

  const connectedIds = new Set<string>();
  for (const e of allEdges) {
    connectedIds.add(e.from);
    connectedIds.add(e.to);
  }
  const isolatedNodes = spec.panels?.length
    ? spec.panels.reduce((acc, p) => {
        if (p.nodes.length <= 1) return acc;
        const pConn = new Set<string>();
        for (const e of p.edges) {
          pConn.add(e.from);
          pConn.add(e.to);
        }
        return (
          acc +
          p.nodes.filter((n) => !pConn.has(n.id) && (!n.group || !pConn.has(n.group))).length
        );
      }, 0)
    : spec.nodes.length > 1
      ? spec.nodes.filter((n) => !connectedIds.has(n.id) && (!n.group || !connectedIds.has(n.group)))
          .length
      : 0;
  const integrity = Math.max(0, 25 - warnings.length * 10 - isolatedNodes * 4);

  const collisions = auditLayoutCollisions(layout);
  const aspectRatio = Number((layout.width / Math.max(1, layout.height)).toFixed(2));
  let geometry = 25;
  geometry -= collisions.nodeOverlaps.length * 10;
  geometry -= collisions.groupOverlaps.length * 6;
  geometry -= collisions.edgeNodeIntersections.length * 6;
  geometry -= collisions.labelNodeOverlaps.length * 5;
  geometry -= collisions.labelLabelOverlaps.length * 5;
  geometry -= collisions.clippedLabels.length * 4;
  if (aspectRatio > 4.5 || aspectRatio < 0.35) geometry -= 6;
  else if (aspectRatio > 3.8 || aspectRatio < 0.45) geometry -= 2;
  if (!spec.plot && !spec.panels?.length && (spec.nodes.length < 3 || spec.nodes.length > 20)) {
    geometry -= 4;
  }
  geometry = Math.max(0, geometry);

  const distinctRoles = new Set(allNodes.map((n) => n.role)).size;
  const distinctShapes = new Set(allNodes.map((n) => n.shape)).size;
  const hasSublabels = allNodes.some((n) => Boolean(n.sublabel) || Boolean(n.details?.length));
  const hasMath = layout.panels
    ? layout.panels.panels.some(
        (p) =>
          hasMathSyntax(p.spec.title ?? '') ||
          Boolean(p.layout.plot?.labels.some((l) => hasMathSyntax(l.text))) ||
          p.spec.nodes.some((n) => hasMathSyntax(n.label) || hasMathSyntax(n.sublabel ?? '')) ||
          p.spec.edges.some((e) => hasMathSyntax(e.label ?? ''))
      )
    : layout.plot
      ? layout.plot.labels.some((l) => hasMathSyntax(l.text))
      : spec.nodes.some((n) => hasMathSyntax(n.label) || hasMathSyntax(n.sublabel ?? '')) ||
        spec.edges.some((e) => hasMathSyntax(e.label ?? ''));

  let expressiveness = 0;
  if (layout.panels && spec.panels?.length) {
    const hasDiagramPanel = spec.panels.some((p) => p.nodes.length > 0);
    const hasPlotPanel = spec.panels.some((p) => Boolean(p.plot));
    const hasPanelTitles = spec.panels.some((p) => Boolean(p.title));
    expressiveness =
      (spec.title ? 4 : 0) +
      (spec.panels.length >= 2 ? 5 : 2) +
      (hasPanelTitles ? 3 : 0) +
      (hasDiagramPanel && hasPlotPanel ? 4 : distinctRoles >= 2 || hasPlotPanel ? 2 : 0) +
      (hasMath ? 2 : 0) +
      (spec.caption ? 2 : 0);
  } else if (spec.plot && layout.plot) {
    const p = spec.plot;
    const uncertainty = layout.plot.errors || layout.plot.traces.some((t) => t.bands.length);
    expressiveness =
      (spec.title ? 3 : 0) +
      (p.xLabel ? 4 : 0) +
      (p.yLabel ? 4 : 0) +
      (layout.plot.series.length > 1 ? 4 : 0) +
      (uncertainty ? 3 : 0) +
      (p.legend !== 'none' ? 2 : 0) +
      (hasMath ? 2 : 0);
  } else {
    if (distinctRoles >= 3) expressiveness += 6;
    else if (distinctRoles >= 2) expressiveness += 3;
    if (distinctShapes >= 2) expressiveness += 4;
    if (spec.groups.length >= 1) expressiveness += 4;
    if (hasSublabels) expressiveness += 3;
    if (spec.title || spec.system) expressiveness += 3;
  }
  expressiveness = Math.min(20, expressiveness);

  return {
    total: syntax + integrity + geometry + expressiveness,
    valid: true,
    warningsCount: warnings.length,
    nodeCount: allNodes.length,
    edgeCount: allEdges.length,
    groupCount: allGroups.length,
    aspectRatio,
    hasMath,
    breakdown: { syntax, integrity, geometry, expressiveness },
  };
}
