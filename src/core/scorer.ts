import { parseDiagramYaml } from './parser';
import { auditLayoutCollisions, layoutDiagram } from './layout';
import { hasMathSyntax } from './math';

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
export async function scoreDiagramYaml(yamlText: string): Promise<DiagramQualityScore> {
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

  const { spec, warnings } = parsed;
  const layout = await layoutDiagram(spec);

  const syntax = 30;

  const connectedIds = new Set<string>();
  for (const e of spec.edges) {
    connectedIds.add(e.from);
    connectedIds.add(e.to);
  }
  const isolatedNodes =
    spec.nodes.length > 1
      ? spec.nodes.filter((n) => !connectedIds.has(n.id) && (!n.group || !connectedIds.has(n.group))).length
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
  if (!spec.plot && (spec.nodes.length < 3 || spec.nodes.length > 20)) geometry -= 4;
  geometry = Math.max(0, geometry);

  const distinctRoles = new Set(spec.nodes.map((n) => n.role)).size;
  const distinctShapes = new Set(spec.nodes.map((n) => n.shape)).size;
  const hasSublabels = spec.nodes.some((n) => Boolean(n.sublabel) || Boolean(n.details?.length));
  const hasMath = layout.plot ? layout.plot.labels.some(l => hasMathSyntax(l.text)) :
    spec.nodes.some((n) => hasMathSyntax(n.label) || hasMathSyntax(n.sublabel ?? '')) ||
    spec.edges.some((e) => hasMathSyntax(e.label ?? ''));

  let expressiveness = 0;
  if (distinctRoles >= 3) expressiveness += 6;
  else if (distinctRoles >= 2) expressiveness += 3;
  if (distinctShapes >= 2) expressiveness += 4;
  if (spec.groups.length >= 1) expressiveness += 4;
  if (hasSublabels) expressiveness += 3;
  if (spec.title) expressiveness += 3;
  if (spec.plot && layout.plot) {
    const p = spec.plot;
    const uncertainty = layout.plot.errors || layout.plot.traces.some(t => t.bands.length);
    expressiveness = (spec.title ? 3 : 0) + (p.xLabel ? 4 : 0) + (p.yLabel ? 4 : 0)
      + (layout.plot.series.length > 1 ? 4 : 0) + (uncertainty ? 3 : 0)
      + (p.legend !== 'none' ? 2 : 0) + (hasMath ? 2 : 0);
  }
  expressiveness = Math.min(20, expressiveness);

  return {
    total: syntax + integrity + geometry + expressiveness,
    valid: true,
    warningsCount: warnings.length,
    nodeCount: spec.nodes.length,
    edgeCount: spec.edges.length,
    groupCount: spec.groups.length,
    aspectRatio,
    hasMath,
    breakdown: { syntax, integrity, geometry, expressiveness },
  };
}
