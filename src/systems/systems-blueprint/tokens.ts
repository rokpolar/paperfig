import type { SemanticRole } from '../../core/schema';
import type { SystemPanelDefaults } from '../types';

/**
 * Design System 2 (`systems-blueprint`): Systems & Hardware Schematic Blueprint.
 * Grounded in ACM SOSP (vLLM), USENIX NSDI (MetaDB, In-Network, MegaScale),
 * USENIX OSDI (DistServe), FAST (Mooncake), and IEEE Transactions conventions.
 */

export const SYS_SERIF_FONT = "'Times New Roman', 'STIX Two Text', Georgia, serif";
export const SYS_SANS_FONT = "'Helvetica Neue', Arial, Helvetica, sans-serif";
export const SYS_MONO_FONT = "'JetBrains Mono', 'SFMono-Regular', Menlo, Consolas, monospace";

export const SYS_CANVAS_BG = '#FFFFFF';
export const SYS_INK_PRIMARY = '#000000';
export const SYS_INK_DARK = '#1A1A1A';
export const SYS_INK_MUTED = '#4B5563';
export const SYS_INK_SUBTLE = '#666666';

export const SYS_CORNER_RADIUS = 0;
export const SYS_NODE_STROKE_WIDTH = 1.2;
export const SYS_GROUP_STROKE_WIDTH = 1.25;
export const SYS_EDGE_STROKE_WIDTH = 1.25;
export const SYS_CELL_STROKE_WIDTH = 1.0;
export const SYS_TIER_BREAK_WIDTH = 1.4;

export const SYS_CASCADE_OFFSET_X = 5;
export const SYS_CASCADE_OFFSET_Y = -5;
export const SYS_CASCADE_REAR_LAYERS = 2;

export const SYS_GROUP_HEADER_HEIGHT = 25;
export const SYS_STEP_BADGE_RADIUS = 8;

export interface BlueprintRolePalette {
  /** Leaf box background (white or pale print-safe tint). */
  leafFill: string;
  /** Structural enclosure / container background. */
  groupFill: string;
  /** Crisp primary outline color. */
  stroke: string;
  /** Semantic wire / bus color when used on edges. */
  wireColor: string;
  /** Primary ink color for text. */
  text: string;
  /** Table header shading if a table node carries this role. */
  tableHeaderFill: string;
}

export const SYS_ROLE_PALETTE: Record<SemanticRole, BlueprintRolePalette> = {
  neutral: {
    leafFill: '#FFFFFF',
    groupFill: '#EEF2F5',
    stroke: '#000000',
    wireColor: '#000000',
    text: '#000000',
    tableHeaderFill: '#DBDDDD',
  },
  input: {
    leafFill: '#F5F5F5',
    groupFill: '#F2F2F2',
    stroke: '#000000',
    wireColor: '#2D75B6',
    text: '#000000',
    tableHeaderFill: '#DBDDDD',
  },
  encoder: {
    leafFill: '#CFE2F3',
    groupFill: '#CFE2F3',
    stroke: '#000000',
    wireColor: '#2D75B6',
    text: '#000000',
    tableHeaderFill: '#BAC8D3',
  },
  attention: {
    leafFill: '#FFF2CC',
    groupFill: '#FFF2CC',
    stroke: '#000000',
    wireColor: '#C65A11',
    text: '#000000',
    tableHeaderFill: '#EDE1BE',
  },
  decoder: {
    leafFill: '#D9EAD3',
    groupFill: '#D9EAD3',
    stroke: '#000000',
    wireColor: '#548235',
    text: '#000000',
    tableHeaderFill: '#C9DFC2',
  },
  memory: {
    leafFill: '#EEF2F5',
    groupFill: '#EEF2F5',
    stroke: '#000000',
    wireColor: '#647687',
    text: '#000000',
    tableHeaderFill: '#E7D4D4',
  },
  output: {
    leafFill: '#FCE5CD',
    groupFill: '#F5E8DC',
    stroke: '#000000',
    wireColor: '#E0A82E',
    text: '#000000',
    tableHeaderFill: '#EAD4BC',
  },
  loss: {
    leafFill: '#F4CCCC',
    groupFill: '#FFE3E3',
    stroke: '#000000',
    wireColor: '#C65C53',
    text: '#000000',
    tableHeaderFill: '#E7D4D4',
  },
  freeze: {
    leafFill: '#E7E7E7',
    groupFill: '#E9E9E9',
    stroke: '#1A1A1A',
    wireColor: '#595959',
    text: '#000000',
    tableHeaderFill: '#D5D8D8',
  },
  accent: {
    leafFill: '#E8E6F2',
    groupFill: '#E8E6F2',
    stroke: '#000000',
    wireColor: '#8F6DB8',
    text: '#000000',
    tableHeaderFill: '#D5D1E6',
  },
};

export const SYS_STRATA_SHADES: Record<'white' | 'light' | 'mid' | 'dark', string> = {
  white: '#FFFFFF',
  light: '#F1F3F3',
  mid: '#E2E4E4',
  dark: '#D5D8D8',
};

export type SystemsHatchKind =
  | 'solid'
  | 'diag-45-white'
  | 'diag-135-white'
  | 'cross-white'
  | 'diag-45-dark'
  | 'horiz-white'
  | 'dots-white'
  | 'diag-135-dark';

export interface SystemsPlotSeriesToken {
  fill: string;
  stroke: string;
  hatch: SystemsHatchKind;
  dash: string;
  marker: 'circle' | 'square' | 'triangle' | 'diamond';
  hollow: boolean;
}

/**
 * High-contrast grayscale-legible print-safe series tokens matching
 * FlashInfer (`#6AAED6`, `#08306B` + 45° white hatch), MegaScale, and IEEE TC/TPAMI.
 */
export const SYS_PLOT_SERIES: readonly SystemsPlotSeriesToken[] = [
  {
    fill: '#6AAED6',
    stroke: '#08306B',
    hatch: 'solid',
    dash: '',
    marker: 'circle',
    hollow: false,
  },
  {
    fill: '#08306B',
    stroke: '#08306B',
    hatch: 'diag-45-white',
    dash: '6 3.5',
    marker: 'square',
    hollow: true,
  },
  {
    fill: '#555555',
    stroke: '#1A1A1A',
    hatch: 'diag-135-white',
    dash: '7 2.5 1.5 2.5',
    marker: 'triangle',
    hollow: false,
  },
  {
    fill: '#D95F02',
    stroke: '#8C3B00',
    hatch: 'cross-white',
    dash: '2 2.5',
    marker: 'diamond',
    hollow: true,
  },
  {
    fill: '#2D75B6',
    stroke: '#172C51',
    hatch: 'diag-45-dark',
    dash: '9 3',
    marker: 'square',
    hollow: false,
  },
  {
    fill: '#548235',
    stroke: '#274E13',
    hatch: 'horiz-white',
    dash: '4 2.5',
    marker: 'circle',
    hollow: true,
  },
  {
    fill: '#8F6DB8',
    stroke: '#4A346B',
    hatch: 'dots-white',
    dash: '5 2 1.5 2',
    marker: 'diamond',
    hollow: false,
  },
  {
    fill: '#919191',
    stroke: '#262626',
    hatch: 'diag-135-dark',
    dash: '1.5 2.5',
    marker: 'triangle',
    hollow: true,
  },
];

export const SYS_PLOT_ROLE_COLOR: Record<SemanticRole, string> = {
  neutral: '#555555',
  input: '#6AAED6',
  encoder: '#08306B',
  attention: '#D95F02',
  decoder: '#548235',
  memory: '#647687',
  output: '#2D75B6',
  loss: '#C65C53',
  freeze: '#7F8080',
  accent: '#8F6DB8',
};

export const SYS_PANEL_DEFAULTS: SystemPanelDefaults = {
  frame: 'none',
  labelStyle: 'lower-paren',
  labelPosition: 'bottom',
  gap: 24,
  fontFamily: SYS_SERIF_FONT,
  background: SYS_CANVAS_BG,
  titleColor: SYS_INK_PRIMARY,
  subtitleColor: SYS_INK_MUTED,
  borderRadius: 0,
  dividerColor: SYS_INK_PRIMARY,
};

export const SYS_EDGE_DASH: Record<'solid' | 'dashed' | 'dotted', string> = {
  solid: '',
  dashed: '5 3.5',
  dotted: '1.5 2.5',
};

export function getRolePalette(role?: SemanticRole): BlueprintRolePalette {
  return SYS_ROLE_PALETTE[role ?? 'neutral'] ?? SYS_ROLE_PALETTE.neutral;
}

export function getWireColor(role?: SemanticRole, explicit?: string): string {
  if (explicit) return explicit;
  if (!role || role === 'neutral') return SYS_INK_PRIMARY;
  return getRolePalette(role).wireColor;
}

/**
 * Cross-node dash-dot pool slicing colors measured from Mooncake (FAST 2025, Fig. 1):
 * - encoder/prefill: #2D75B6
 * - memory/kvcache:  #548235
 * - decoder/decode:  #C65A11
 * - default:         #4A7EC7
 */
export const SYS_POOL_COLORS: Partial<Record<SemanticRole, string>> = {
  encoder: '#2D75B6',
  memory: '#548235',
  decoder: '#C65A11',
  attention: '#C65A11',
  output: '#C65A11',
  loss: '#C65C53',
  accent: '#8F6DB8',
  input: '#4A7EC7',
  neutral: '#4A7EC7',
  freeze: '#595959',
};

export function getPoolColor(role?: SemanticRole): string {
  if (!role) return '#4A7EC7';
  return SYS_POOL_COLORS[role] ?? '#4A7EC7';
}

export interface TimelinePhaseToken {
  fill: string;
  label: string;
  defaultHatched?: boolean;
}

/**
 * Measured pipeline/timeline phase fills from MegaScale (NSDI 2024) & FlashInfer (2025).
 */
export const SYS_TIMELINE_PHASES: Record<
  'forward' | 'backward' | 'comm' | 'bubble' | 'prefill' | 'decode' | 'custom',
  TimelinePhaseToken
> = {
  forward: { fill: '#D5E8D4', label: 'Forward' },
  backward: { fill: '#D0CEE2', label: 'Backward' },
  comm: { fill: '#B0E3E6', label: 'Comm' },
  bubble: { fill: '#D9D9D9', label: 'Bubble', defaultHatched: true },
  prefill: { fill: '#7EA6E0', label: 'Prefill' },
  decode: { fill: '#FFE6CC', label: 'Decode' },
  custom: { fill: '#EAF1FC', label: 'Other' },
};
