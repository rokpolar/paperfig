import { z } from 'zod';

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
});
export type GroupSpec = z.infer<typeof GroupSpecSchema>;

export const EdgeSpecSchema = z.object({
  id: z.string().optional(),
  from: z.string().min(1),
  to: z.string().min(1),
  label: z.string().optional(),
  style: EdgeStyleSchema.optional().default('solid'),
  curve: EdgeCurveSchema.optional().default('orthogonal'),
  arrow: z.enum(['end', 'both', 'none']).optional().default('end'),
  role: SemanticRoleSchema.optional(),
  fromSide: PortSideSchema.optional().default('auto'),
  toSide: PortSideSchema.optional().default('auto'),
  arc: z.number().optional(),
  dashed: z.boolean().optional(),
});
export type EdgeSpec = z.infer<typeof EdgeSpecSchema>;

export const DiagramSpecSchema = z.object({
  title: z.string().optional(),
  subtitle: z.string().optional(),
  caption: z.string().optional(),
  theme: ThemeIdSchema.optional().default('neurips'),
  cardStyle: CardStyleSchema.optional(),
  direction: LayoutDirectionSchema.optional().default('LR'),
  padding: z.number().min(8).max(120).optional().default(32),
  spacing: z
    .object({
      node: z.number().min(10).max(200).optional(),
      layer: z.number().min(16).max(260).optional(),
      group: z.number().min(12).max(100).optional(),
    })
    .optional(),
  widthMode: z.enum(['auto', 'single-col', 'double-col']).optional().default('auto'),
  groups: z.array(GroupSpecSchema).optional().default([]),
  nodes: z.array(NodeSpecSchema).min(1, 'Diagram must contain at least one node'),
  edges: z.array(EdgeSpecSchema).optional().default([]),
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
