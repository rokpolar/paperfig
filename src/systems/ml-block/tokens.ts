import type { SemanticRole } from '../../core/schema';

export const FONT = 'Helvetica, Arial, sans-serif';
export const INK = '#000000';
export const TEXT = '#111827';

/** Borderless flat pastel fills (DiT / Mamba / ViT). */
export const ROLE_FILL: Record<SemanticRole, string> = {
  input: '#D8DCE6',
  output: '#D8DCE6',
  encoder: '#C6DBFE',
  attention: '#F9CC8B',
  decoder: '#C3E3BD',
  loss: '#FBA09E',
  memory: '#E1D5E7',
  freeze: '#E5E7EB',
  accent: '#B7E4D8',
  neutral: '#ECEEF2',
};

/** Seaborn deep, extended with two ColorBrewer Dark2 hues. */
export const PLOT_PALETTE = ['#4C72B0', '#DD8452', '#55A868', '#C44E52', '#8172B3', '#1B9E77', '#E6AB02'];

export const GEO = {
  minPillWidth: 156,
  pillHeight: 34,
  lineHeight: 16,
  subLineHeight: 13,
  radius: 7,
  opSize: 28,
  cell: 14,
  cellGap: 3,
  gapTight: 18,
  gapOp: 36,
  gapBranch: 28,
  rowGapX: 14,
  groupGapX: 30,
  zonePad: 16,
  nestedPad: 10,
  nestedLabel: 16,
  railOffset: 22,
  railStep: 12,
  columnGap: 32,
  wire: 1.6,
  zoneRadius: 18,
  dimOpacity: 0.32,
  trapezoidInset: 16,
  /** Isometric extrusion of a tensor-cube; its node box is front face + extrusion. */
  cubeDx: 10,
  cubeDy: 8,
  /** Pill-to-pill gap between dual-stream columns, and the minimum gap between their boxes. */
  streamGap: 44,
  streamBoxGap: 12,
  zoomGap: 60,
  zoomStackGap: 28,
  haloWidth: 5.5,
} as const;

export const TYPE = { label: 13, sub: 10.5, edge: 12.5, column: 14, repeat: 19, group: 11.5, title: 14, caption: 11 } as const;

export const ZONE_FILL = '#F4F5F8';
export const NESTED_FILL = '#EBEDF2';

/** Zoom callouts (DeepSeek-V3 Fig. 2). */
export const ZOOM = { ink: '#2D75B6', cone: '#E8EEF6', coneOpacity: 0.35, tint: '#F7FAFD' } as const;

/** Literal SVG 1.1 colors only: rgb()/rgba()/8-digit hex are reduced to #RRGGBB; anything else is rejected. */
export function safeColor(c: string | undefined): string | undefined {
  if (!c) return undefined;
  const s = c.trim();
  if (/^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(s)) return s;
  if (/^#[0-9a-f]{8}$/i.test(s)) return s.slice(0, 7);
  if (/^#[0-9a-f]{4}$/i.test(s)) return s.slice(0, 4);
  const rgb = s.match(/^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)/i);
  if (rgb) {
    const hex = (v: string) => Math.min(255, Math.round(Number(v) || 0)).toString(16).padStart(2, '0');
    return `#${hex(rgb[1])}${hex(rgb[2])}${hex(rgb[3])}`;
  }
  const named = /^(black|white|gray|grey|silver|red|maroon|yellow|olive|lime|green|aqua|teal|blue|navy|fuchsia|purple|orange|pink|brown|cyan|magenta|gold|coral|salmon|khaki|violet|indigo|turquoise|crimson|orchid|plum|tan|beige|ivory|lavender|none|transparent)$/i;
  return named.test(s) ? (s.toLowerCase() === 'transparent' ? 'none' : s) : undefined;
}
