import { sanitizeSvgColor } from '../../core/math';
import type { SemanticRole } from '../../core/schema';

export const FONT = "-apple-system, BlinkMacSystemFont, 'Inter', 'Helvetica Neue', Arial, sans-serif";

export const COLOR = {
  canvas: '#FFFFFF',
  stage: '#F8FAFC',
  nested: '#F1F5F9',
  stageBorder: '#E2E8F0',
  hairline: '#E2E8F0',
  title: '#111827',
  muted: '#64748B',
  faint: '#94A3B8',
  depth: '#E4E4E7',
  wire: '#64748B',
  pillBorder: '#CBD5E1',
  pillText: '#334155',
  step: '#18181B',
  stageBadge: '#475569',
} as const;

export interface CardPaint {
  fill: string;
  border: string;
  label: string;
  sub: string;
  dashed?: boolean;
}

const NEUTRAL: CardPaint = { fill: '#FFFFFF', border: '#D4D4D8', label: '#111827', sub: '#64748B' };
const FOCAL: CardPaint = { fill: '#EEF2FF', border: '#6366F1', label: '#1E1B4B', sub: '#4338CA' };
const SKY: CardPaint = { fill: '#F0F9FF', border: '#7DD3FC', label: '#0C4A6E', sub: '#0369A1' };
const EMERALD: CardPaint = { fill: '#ECFDF5', border: '#34D399', label: '#064E3B', sub: '#047857' };

export const ROLE_PAINT: Record<SemanticRole, CardPaint> = {
  neutral: NEUTRAL,
  input: NEUTRAL,
  attention: FOCAL,
  accent: FOCAL,
  encoder: SKY,
  memory: SKY,
  decoder: EMERALD,
  output: EMERALD,
  loss: { fill: '#FFF1F2', border: '#FB7185', label: '#881337', sub: '#BE123C' },
  freeze: { fill: '#F8FAFC', border: '#E2E8F0', label: '#94A3B8', sub: '#94A3B8', dashed: true },
};

const ROLE_WIRE: Partial<Record<SemanticRole, string>> = {
  attention: '#4F46E5',
  accent: '#4F46E5',
  loss: '#E11D48',
  output: '#059669',
  decoder: '#059669',
};
export const wireColor = (role?: SemanticRole): string => (role && ROLE_WIRE[role]) ?? COLOR.wire;

export const TYPE = { title: 16, subtitle: 11.5, stage: 12, label: 12.5, sub: 10, edge: 9.5, step: 9.5, caption: 11 } as const;
export const LINE = { label: 16, sub: 13.5 } as const;

export const GEO = {
  stageRadius: 14,
  cardRadius: 10,
  wire: 1.4,
  bend: 10,
  stagePad: 16,
  stageGap: 40,
  freeGap: 60,
  cardPadX: 16,
  cardPadY: 11,
  minCard: 124,
  wrap: 168,
  headerH: 34,
  drumRy: 6,
  dim: 0.45,
} as const;

/** Colorblind-safe categorical order; slots 0-4 are the core palette. */
export const PLOT_PALETTE = ['#4F46E5', '#0EA5E9', '#10B981', '#F59E0B', '#64748B', '#DB2777', '#7C3AED', '#0F766E'] as const;
export const PLOT = { accent: '#4F46E5', neutral: '#CBD5E1', grid: '#F1F5F9', axis: '#CBD5E1' } as const;

export const RAMPS = {
  diverging: ['#E11D48', '#FDA4AF', '#FFFFFF', '#A5B4FC', '#4338CA'],
  sequential: ['#F5F7FF', '#C7D2FE', '#818CF8', '#4F46E5', '#312E81'],
  viridis: ['#440154', '#3B528B', '#21918C', '#5EC962', '#FDE725'],
} as const;

const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));

/** Linear blend of two #RRGGBB colors, t = 0 returns `a`. */
export function mix(a: string, b: string, t: number): string {
  const [p, q] = [rgb(a), rgb(b)];
  return `#${p.map((v, i) => Math.round(v + (q[i] - v) * t).toString(16).padStart(2, '0')).join('').toUpperCase()}`;
}

function luminance(hex: string): number {
  const [r, g, b] = rgb(hex).map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export const inkOn = (fill: string): string =>
  !/^#[0-9a-f]{6}$/i.test(fill) || luminance(fill) > 0.3 ? COLOR.title : '#FFFFFF';

/** Any author color becomes a quiet tinted card: faint fill, true-hue border, dark readable text. */
export function paintFromColor(raw: string | undefined): CardPaint | undefined {
  const c = sanitizeSvgColor(raw);
  if (!c) return undefined;
  if (!/^#[0-9a-f]{6}$/i.test(c)) return { ...NEUTRAL, border: c };
  const light = luminance(c) > 0.6;
  return {
    fill: mix(c, '#FFFFFF', light ? 0.6 : 0.92),
    border: light ? mix(c, '#475569', 0.35) : c,
    label: COLOR.title,
    sub: '#475569',
  };
}
