import { z } from 'zod';

export const DesignSystemIdSchema = z.enum([
  'ml-block',
  'systems-blueprint',
  'nature-editorial',
  'clean-flow',
]);
export type DesignSystemId = z.infer<typeof DesignSystemIdSchema>;

export const NodePrimitiveKindSchema = z.enum([
  'default',
  'op',
  'token-grid',
  'trapezoid',
  'trapezoid-up',
  'tensor-cube',
  'strata',
  'table',
  'matrix-patch',
  'vector-strip',
  'drum',
  'ellipsis',
]);
export type NodePrimitiveKind = z.infer<typeof NodePrimitiveKindSchema>;

export const StratumSpecSchema = z.object({
  label: z.string(),
  sublabel: z.string().optional(),
  shade: z.enum(['white', 'light', 'mid', 'dark']).optional(),
});
export type StratumSpec = z.infer<typeof StratumSpecSchema>;

export const TableSpecSchema = z.object({
  headers: z.array(z.string()).optional(),
  rows: z.array(z.array(z.string())).min(1),
  cellFills: z.array(z.array(z.string().optional())).optional(),
});
export type TableSpec = z.infer<typeof TableSpecSchema>;

export const WireLegendItemSchema = z.object({
  label: z.string().min(1),
  style: z.enum(['solid', 'dashed', 'dotted']).optional().default('solid'),
  color: z.string().optional(),
  arrow: z.enum(['end', 'both', 'none']).optional().default('end'),
});
export type WireLegendItem = z.infer<typeof WireLegendItemSchema>;

export const DataTrackSpecSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  color: z.string().optional(),
  role: z.enum([
    'input',
    'encoder',
    'attention',
    'decoder',
    'output',
    'loss',
    'memory',
    'freeze',
    'accent',
    'neutral',
  ]).optional(),
  glyph: z.enum(['matrix', 'strip', 'drum', 'none']).optional(),
});
export type DataTrackSpec = z.infer<typeof DataTrackSpecSchema>;

export const ThemeIdSchema = z.enum([
  'neurips',
  'ieee',
  'nature',
  'cvpr-vivid',
  'minimal-mono',
  'handdrawn-paper',
  'github-light',
  'github-dark',
  'stripe-clean',
  'vercel-dark',
  'blueprint',
  'chalkboard',
]);
export type ThemeId = z.infer<typeof ThemeIdSchema>;

export const CardStyleSchema = z.enum([
  'soft-tint',
  'header-band',
  'left-accent',
  'editorial',
  'sketch',
  'glass',
]);
export type CardStyle = z.infer<typeof CardStyleSchema>;

export const SemanticRoleSchema = z.enum([
  'input',
  'encoder',
  'attention',
  'decoder',
  'output',
  'loss',
  'memory',
  'freeze',
  'accent',
  'neutral',
]);
export type SemanticRole = z.infer<typeof SemanticRoleSchema>;

export const NodeShapeSchema = z.enum([
  'rounded',
  'box',
  'pill',
  'stack',
  'tensor',
  'cylinder',
  'diamond',
  'circle',
  'note',
]);
export type NodeShape = z.infer<typeof NodeShapeSchema>;

export const LayoutDirectionSchema = z.enum(['LR', 'TB', 'RL', 'BT']);
export type LayoutDirection = z.infer<typeof LayoutDirectionSchema>;

export const EdgeStyleSchema = z.enum(['solid', 'dashed', 'dotted']);
export type EdgeStyle = z.infer<typeof EdgeStyleSchema>;

export const EdgeCurveSchema = z.enum(['orthogonal', 'curved', 'straight']);
export type EdgeCurve = z.infer<typeof EdgeCurveSchema>;

export const PortSideSchema = z.enum(['top', 'bottom', 'left', 'right', 'auto']);
export type PortSide = z.infer<typeof PortSideSchema>;

/** Literal CSS colors only: these land in SVG attributes, so url(...) and markup must not get through. */
const ColorSchema = z
  .string()
  .regex(
    /^(#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})|[a-z]+|(?:rgb|hsl)a?\([\d\s.,%/-]+\))$/i,
    'Expected a CSS color such as "#2563EB", "teal" or "rgb(37, 99, 235)"'
  );

const DetailItemSchema = z.preprocess((val) => {
  if (typeof val === 'string') return val;
  if (val && typeof val === 'object' && !Array.isArray(val)) {
    const entries = Object.entries(val as Record<string, unknown>);
    if (entries.length === 1) {
      return `${entries[0][0]}: ${String(entries[0][1] ?? '')}`;
    }
  }
  return val;
}, z.string());

export const NodeSpecSchema = z.object({
  id: z.string().min(1),
  label: z.string(),
  sublabel: z.string().optional(),
  icon: z.string().optional(),
  details: z.array(DetailItemSchema).optional(),
  tags: z.array(z.string()).optional(),
  shape: NodeShapeSchema.optional().default('rounded'),
  role: SemanticRoleSchema.optional().default('neutral'),
  badge: z.string().optional(),
  group: z.string().optional(),
  width: z.number().positive().optional(),
  height: z.number().positive().optional(),
  pos: z.tuple([z.number(), z.number()]).optional(),
  color: ColorSchema.optional(),
  stroke: ColorSchema.optional(),
  textColor: ColorSchema.optional(),
  dashed: z.boolean().optional(),
  kind: NodePrimitiveKindSchema.optional(),
  tokens: z.array(z.string()).optional(),
  dimmed: z.boolean().optional(),
  strata: z.array(StratumSpecSchema).optional(),
  table: TableSpecSchema.optional(),
  cascade: z.boolean().optional(),
  weight: z.number().positive().optional(),
  glyph: z.enum(['matrix', 'strip', 'drum', 'none']).optional(),
  spanGroups: z.array(z.string().min(1)).optional(),
});
export type NodeSpec = z.infer<typeof NodeSpecSchema>;

export const GroupSpecSchema = z.object({
  id: z.string().min(1),
  label: z.string(),
  badge: z.string().optional(),
  role: SemanticRoleSchema.optional().default('neutral'),
  parent: z.string().optional(),
  style: z.enum(['dashed', 'solid', 'subtle']).optional().default('dashed'),
  padding: z.number().min(8).max(80).optional(),
  direction: LayoutDirectionSchema.optional(),
  repeat: z.string().optional(),
  dimmed: z.boolean().optional(),
  variant: z.enum(['stack', 'column', 'zone', 'enclosure', 'pool', 'slab']).optional(),
  tierBreak: z.boolean().optional(),
  cascade: z.boolean().optional(),
  zoomFrom: z.string().min(1).optional(),
  spanNodes: z.array(z.string().min(1)).optional(),
});
export type GroupSpec = z.infer<typeof GroupSpecSchema>;

export const EdgeSpecSchema = z.object({
  id: z.string().optional(),
  from: z.string().min(1),
  to: z.string().min(1),
  label: z.string().optional(),
  step: z.union([z.number().int().positive(), z.string().min(1)]).optional(),
  style: EdgeStyleSchema.optional().default('solid'),
  curve: EdgeCurveSchema.optional().default('orthogonal'),
  arrow: z.enum(['end', 'both', 'none']).optional().default('end'),
  role: SemanticRoleSchema.optional(),
  fromSide: PortSideSchema.optional().default('auto'),
  toSide: PortSideSchema.optional().default('auto'),
  arc: z.number().optional(),
  dashed: z.boolean().optional(),
  rail: z.enum(['left', 'right', 'residual', 'cond']).optional(),
  track: z.string().optional(),
  recycle: z.boolean().optional(),
});
export type EdgeSpec = z.infer<typeof EdgeSpecSchema>;

const finite = z.number().finite();
const pair = z.tuple([finite, finite]);
const coordinate = z.union([finite, z.string()]);
const emphasis = {
  role: SemanticRoleSchema.optional(),
  highlight: z.boolean().optional(),
  color: ColorSchema.optional(),
};
const plotOptions = {
  width: finite.positive().optional(),
  height: finite.positive().optional(),
  orientation: z.enum(['vertical', 'horizontal']).default('vertical'),
  xLabel: z.string().optional(),
  yLabel: z.string().optional(),
  xScale: z.enum(['linear', 'log']).default('linear'),
  yScale: z.enum(['linear', 'log']).default('linear'),
  xDomain: pair.optional(),
  yDomain: pair.optional(),
  xUnit: z.string().optional(),
  yUnit: z.string().optional(),
  yFormat: z.string().optional(),
  y2Label: z.string().optional(),
  y2Domain: pair.optional(),
  y2Unit: z.string().optional(),
  better: z.enum(['higher', 'lower']).optional(),
  entityColors: z.record(z.string(), ColorSchema).optional(),
  entitySlots: z.record(z.string(), z.number().int().nonnegative()).optional(),
  grid: z.boolean().optional(),
  showValues: z.boolean().optional(),
  directLabels: z.boolean().optional(),
  legend: z.enum(['top', 'right', 'inside-tr', 'inside-tl', 'inside-br', 'inside-bl', 'none']).optional(),
  inset: z.object({
    xDomain: pair,
    yDomain: pair,
    position: z.enum(['tr', 'tl', 'br', 'bl']).optional().default('tr'),
    widthRatio: z.number().min(0.18).max(0.55).optional().default(0.38),
    heightRatio: z.number().min(0.18).max(0.55).optional().default(0.38),
    label: z.string().optional(),
  }).optional(),
  baseline: z.object({
    value: finite, label: z.string().optional(),
    axis: z.enum(['x', 'y']).default('y'),
    style: z.enum(['dashed', 'dotted']).default('dashed'),
  }).optional(),
  annotations: z.array(z.object({
    x: coordinate, y: finite, text: z.string(),
    dx: finite.optional(), dy: finite.optional(), role: SemanticRoleSchema.optional(),
  })).optional(),
  significance: z.array(z.object({
    from: z.string().min(1),
    to: z.string().min(1),
    label: z.string().min(1),
  })).optional(),
};

const pointSeries = z.array(z.object({
  name: z.string(),
  role: SemanticRoleSchema.optional(),
  color: ColorSchema.optional(),
  style: EdgeStyleSchema.optional(),
  marker: z.enum(['circle', 'square', 'triangle', 'diamond', 'none']).optional(),
  connect: z.boolean().optional(),
  yAxis: z.enum(['left', 'right']).optional().default('left'),
  points: z.array(z.object({
    x: coordinate, y: finite, error: finite.nonnegative().optional(),
    band: pair.optional(), label: z.string().optional(),
    size: finite.positive().optional(), highlight: z.boolean().optional(),
  })).nonempty(),
})).nonempty();

const laneRef = z.union([z.number().int().nonnegative(), z.string().min(1)]);

export const PlotSpecSchema = z.discriminatedUnion('kind', [
  z.object({
    ...plotOptions, kind: z.literal('bar'),
    bars: z.array(z.object({
      ...emphasis, label: z.string(), value: finite, error: finite.nonnegative().optional(),
      valueLabel: z.string().optional(),
      points: z.array(finite).optional(),
    })).nonempty(),
  }),
  z.object({
    ...plotOptions, kind: z.literal('grouped-bar'),
    categories: z.array(z.string()).nonempty(),
    series: z.array(z.object({
      ...emphasis, name: z.string(), values: z.array(finite),
      errors: z.array(finite.nonnegative()).optional(),
      points: z.array(z.array(finite)).optional(),
    })).nonempty(),
  }),
  z.object({ ...plotOptions, kind: z.literal('line'), series: pointSeries }),
  z.object({ ...plotOptions, kind: z.literal('scatter'), series: pointSeries }),
  z.object({
    ...plotOptions,
    kind: z.literal('timeline'),
    lanes: z.array(z.string().min(1)).nonempty(),
    blocks: z.array(z.object({
      lane: laneRef,
      start: finite,
      end: finite,
      label: z.string().optional(),
      phase: z.enum(['forward', 'backward', 'comm', 'bubble', 'prefill', 'decode', 'custom']).optional(),
      role: SemanticRoleSchema.optional(),
      color: ColorSchema.optional(),
      hatched: z.boolean().optional(),
      dashed: z.boolean().optional(),
    })).nonempty(),
    markers: z.array(z.object({
      at: finite,
      label: z.string().optional(),
      style: EdgeStyleSchema.optional().default('dashed'),
      color: ColorSchema.optional(),
    })).optional(),
    dependencies: z.array(z.object({
      fromLane: laneRef,
      fromTime: finite,
      toLane: laneRef,
      toTime: finite,
      style: EdgeStyleSchema.optional().default('dashed'),
    })).optional(),
  }),
  z.object({
    ...plotOptions,
    kind: z.literal('heatmap'),
    rows: z.array(z.string()).nonempty(),
    cols: z.array(z.string()).nonempty(),
    values: z.array(z.array(finite.nullable())).nonempty(),
    cellLabels: z.array(z.array(z.string().optional())).optional(),
    triangle: z.enum(['full', 'lower', 'upper']).optional().default('full'),
    palette: z.enum(['diverging', 'sequential', 'viridis']).optional().default('diverging'),
    valueDomain: pair.optional(),
    colorbarLabel: z.string().optional(),
  }),
]).superRefine((p, ctx) => {
  const issue = (message: string) => ctx.addIssue({ code: 'custom', message });
  function check(axis: 'x' | 'y', value: number | string) {
    if (p[axis === 'x' ? 'xScale' : 'yScale'] === 'log' && (typeof value !== 'number' || value <= 0))
      issue(`${axis} log scale requires positive numeric values and domain bounds`);
  }
  for (const axis of ['x', 'y'] as const) {
    const domain = axis === 'x' ? p.xDomain : p.yDomain;
    if (!domain) continue;
    if (domain[0] >= domain[1]) issue(`${axis}Domain must be increasing`);
    check(axis, domain[0]);
  }
  if (p.y2Domain && p.y2Domain[0] >= p.y2Domain[1]) {
    issue('y2Domain must be increasing');
  }
  if (p.inset) {
    if (p.inset.xDomain[0] >= p.inset.xDomain[1]) issue('inset.xDomain must be increasing');
    if (p.inset.yDomain[0] >= p.inset.yDomain[1]) issue('inset.yDomain must be increasing');
  }
  if (p.baseline) check(p.baseline.axis, p.baseline.value);
  if (p.kind === 'bar') {
    for (const bar of p.bars) check('y', bar.value - (bar.error ?? 0));
  } else if (p.kind === 'grouped-bar') {
    for (const s of p.series) {
      if (s.values.length !== p.categories.length || (s.errors && s.errors.length !== p.categories.length))
        issue('Series values and errors must match categories length');
      if (s.points && s.points.length !== p.categories.length)
        issue('Series points must match categories length');
      s.values.forEach((v, i) => check('y', v - (s.errors?.[i] ?? 0)));
    }
  } else if (p.kind === 'timeline') {
    for (const blk of p.blocks) {
      if (blk.end <= blk.start) issue('Timeline block end must be greater than start');
      if (typeof blk.lane === 'number' && blk.lane >= p.lanes.length) {
        issue(`Timeline lane index ${blk.lane} out of range`);
      } else if (typeof blk.lane === 'string' && !p.lanes.includes(blk.lane)) {
        issue(`Timeline lane "${blk.lane}" not found in lanes`);
      }
    }
  } else if (p.kind === 'heatmap') {
    if (p.values.length !== p.rows.length) issue('Heatmap values rows must match rows length');
    for (const row of p.values) {
      if (row.length !== p.cols.length) issue('Heatmap values columns must match cols length');
    }
    if (p.valueDomain && p.valueDomain[0] >= p.valueDomain[1]) {
      issue('Heatmap valueDomain must be increasing');
    }
  } else {
    for (const s of p.series) for (const pt of s.points) {
      check('x', pt.x);
      check('y', pt.y - (pt.error ?? 0));
      if (pt.band) {
        check('y', pt.band[0]);
        if (pt.band[0] > pt.band[1]) issue('Confidence band must be ordered low to high');
      }
    }
  }
  for (const a of p.annotations ?? []) {
    check('x', a.x);
    check('y', a.y);
  }
}).transform(p => ({
  ...p,
  showValues: p.showValues ?? (p.kind === 'bar'),
  legend: p.legend ?? ((p.kind === 'grouped-bar' || p.kind === 'line' || p.kind === 'scatter') && p.series.length > 1 && !p.directLabels ? 'top' as const : 'none' as const),
}));
export type PlotSpec = z.infer<typeof PlotSpecSchema>;

export const WidthModeSchema = z.enum([
  'auto',
  'single-col',
  'neurips-text',
  'double-col',
  'nature-single',
  'nature-double',
]);
export type WidthMode = z.infer<typeof WidthModeSchema>;

export const PanelLabelStyleSchema = z.enum([
  'lower-paren',
  'upper-paren',
  'lower-bold',
  'upper-bold',
  'none',
]);
export type PanelLabelStyle = z.infer<typeof PanelLabelStyleSchema>;

export const PanelFrameStyleSchema = z.enum(['none', 'subtle', 'card']);
export type PanelFrameStyle = z.infer<typeof PanelFrameStyleSchema>;

export const PanelLabelPositionSchema = z.enum(['top', 'bottom']);
export type PanelLabelPosition = z.infer<typeof PanelLabelPositionSchema>;

export const PanelLayoutSpecSchema = z.object({
  columns: z.number().int().min(1).max(6).optional(),
  gap: z.number().min(8).max(80).optional().default(22),
  labelStyle: PanelLabelStyleSchema.optional(),
  labelPosition: PanelLabelPositionSchema.optional(),
  frame: PanelFrameStyleSchema.optional(),
  alignHeights: z.boolean().optional().default(true),
});
export type PanelLayoutSpec = z.infer<typeof PanelLayoutSpecSchema>;

const SpacingSpecSchema = z
  .object({
    node: z.number().min(10).max(200).optional(),
    layer: z.number().min(16).max(260).optional(),
    group: z.number().min(12).max(100).optional(),
  })
  .optional();

export const PanelSpecSchema = z
  .object({
    id: z.string().min(1).optional(),
    label: z.string().optional(),
    title: z.string().optional(),
    subtitle: z.string().optional(),
    colSpan: z.number().int().min(1).max(6).optional().default(1),
    system: DesignSystemIdSchema.optional(),
    direction: LayoutDirectionSchema.optional(),
    cardStyle: CardStyleSchema.optional(),
    padding: z.number().min(8).max(120).optional().default(18),
    spacing: SpacingSpecSchema,
    entityColors: z.record(z.string(), ColorSchema).optional(),
    wireLegend: z.array(WireLegendItemSchema).optional(),
    tracks: z.array(DataTrackSpecSchema).optional(),
    groups: z.array(GroupSpecSchema).optional().default([]),
    nodes: z.array(NodeSpecSchema).optional().default([]),
    edges: z.array(EdgeSpecSchema).optional().default([]),
    plot: PlotSpecSchema.optional(),
  })
  .superRefine(({ nodes, plot }, ctx) => {
    if (nodes.length && plot) {
      ctx.addIssue({
        code: 'custom',
        message: 'A panel must use either plot or nodes, not both.',
      });
    }
    if (!nodes.length && !plot) {
      ctx.addIssue({
        code: 'custom',
        message: 'Panel must contain at least one node or a plot.',
      });
    }
  });
export type PanelSpec = z.infer<typeof PanelSpecSchema>;

export const DiagramSpecSchema = z
  .object({
    title: z.string().optional(),
    subtitle: z.string().optional(),
    caption: z.string().optional(),
    system: DesignSystemIdSchema.optional(),
    theme: ThemeIdSchema.optional().default('neurips'),
    cardStyle: CardStyleSchema.optional(),
    direction: LayoutDirectionSchema.optional().default('LR'),
    padding: z.number().min(8).max(120).optional().default(32),
    spacing: SpacingSpecSchema,
    widthMode: WidthModeSchema.optional().default('auto'),
    entityColors: z.record(z.string(), ColorSchema).optional(),
    wireLegend: z.array(WireLegendItemSchema).optional(),
    tracks: z.array(DataTrackSpecSchema).optional(),
    panelLayout: PanelLayoutSpecSchema.optional(),
    panels: z.array(PanelSpecSchema).optional(),
    groups: z.array(GroupSpecSchema).optional().default([]),
    nodes: z.array(NodeSpecSchema).optional().default([]),
    plot: PlotSpecSchema.optional(),
    edges: z.array(EdgeSpecSchema).optional().default([]),
  })
  .superRefine(({ nodes, plot, panels }, ctx) => {
    const hasNodes = nodes.length > 0;
    const hasPlot = Boolean(plot);
    const hasPanels = Boolean(panels && panels.length > 0);
    const modes = Number(hasNodes) + Number(hasPlot) + Number(hasPanels);
    if (modes > 1) {
      ctx.addIssue({
        code: 'custom',
        message: 'Use only one of plot, nodes, or panels at the document root.',
      });
    }
    if (modes === 0) {
      ctx.addIssue({
        code: 'custom',
        message: 'Diagram must contain at least one node, a plot, or panels.',
      });
    }
  });
export type DiagramSpec = z.infer<typeof DiagramSpecSchema>;

export interface PositionedNode {
  spec: NodeSpec;
  x: number;
  y: number;
  width: number;
  height: number;
  isManual: boolean;
}

export interface PositionedGroup {
  spec: GroupSpec;
  x: number;
  y: number;
  width: number;
  height: number;
  depth: number;
}

export interface PositionedEdge {
  index: number;
  id: string;
  spec: EdgeSpec;
  points: Array<{ x: number; y: number }>;
  fromSide: 'top' | 'bottom' | 'left' | 'right';
  toSide: 'top' | 'bottom' | 'left' | 'right';
  labelBox?: { x: number; y: number; width: number; height: number };
}

export interface DiagramLayout {
  system?: DesignSystemId;
  systemData?: Record<string, unknown>;
  styleAudit?: import('../systems/types').StyleAuditReport;
  plot?: import('./plot').ComputedPlotLayout;
  panels?: import('./panels').ComputedPanelsLayout;
  spec: DiagramSpec;
  width: number;
  height: number;
  offsetX: number;
  offsetY: number;
  headerHeight: number;
  nodes: PositionedNode[];
  groups: PositionedGroup[];
  edges: PositionedEdge[];
  nodeMap: Map<string, PositionedNode>;
  groupMap: Map<string, PositionedGroup>;
}
