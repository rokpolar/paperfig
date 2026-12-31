import type {
  DiagramLayout,
  DiagramSpec,
  PanelFrameStyle,
  PanelLabelPosition,
  PanelLabelStyle,
} from '../core/schema';

export type DesignSystemId = 'ml-block' | 'systems-blueprint' | 'nature-editorial' | 'clean-flow';

export interface StyleAuditReport {
  system: DesignSystemId;
  /** Deterministic normalizations automatically enforced to guarantee provider-invariant style. */
  normalizations: string[];
  /** Hard style-contract violations that fail strict checking if unresolved. */
  violations: string[];
  /** Advisory suggestions for even higher venue fidelity. */
  suggestions: string[];
}

export interface SystemRenderOptions {
  idPrefix?: string;
  transparent?: boolean;
  inlineArrowheads?: boolean;
  cleanForExport?: boolean;
}

export interface SystemPanelDefaults {
  frame: PanelFrameStyle;
  labelStyle: PanelLabelStyle;
  labelPosition: PanelLabelPosition;
  gap: number;
  fontFamily: string;
  background: string;
  titleColor: string;
  subtitleColor: string;
  borderRadius: number;
  dividerColor?: string;
}

export interface DesignSystemEngine {
  readonly id: DesignSystemId;
  readonly name: string;
  readonly description: string;
  readonly references: readonly string[];
  readonly panelDefaults: SystemPanelDefaults;
  /** Provider-invariant deterministic normalizer & style-contract auditor. */
  normalize(spec: DiagramSpec): { spec: DiagramSpec; audit: StyleAuditReport };
  /** Completely isolated layout engine owned exclusively by this design system. */
  layout(spec: DiagramSpec): Promise<DiagramLayout>;
  /** Renders inner SVG defs + body (used both by standalone SVG and multi-panel composer). */
  renderBody(layout: DiagramLayout, opts?: SystemRenderOptions): { defs: string; body: string };
  /** Renders a complete pure standalone SVG document (zero foreignObject/rgba/scripts). */
  renderSvg(layout: DiagramLayout, opts?: SystemRenderOptions): string;
}
