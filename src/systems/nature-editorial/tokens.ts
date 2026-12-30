import type { SemanticRole } from '../../core/schema';

export const FONT = 'Helvetica, "Helvetica Neue", Arial, sans-serif';

export const INK = '#000000';
export const TEXT = '#111827';
export const HAIRLINE = '#52525B';
export const HIGHWAY = '#123693';
export const HAIR_W = 0.7;
export const WIRE_W = 1.15;
export const AXIS_W = 0.75;
export const WHISKER_W = 0.9;
export const BEND_R = 6;
export const HIGHWAY_BEND_R = 5;
export const PILL_INK = '#2F5560';

export const SIZE = { label: 12, sub: 10.5, detail: 9.8, edge: 10.5, tick: 10.5, axis: 11.5, panel: 13.5, title: 13 };

/** Ultra-pale module tints, one per semantic role. */
export const ROLE_FILL: Record<SemanticRole, string> = {
  input: '#F8F9FA', encoder: '#EDF4FA', attention: '#FDF5EB', decoder: '#EBF7F5', output: '#F6F8F7',
  loss: '#FBEAEA', memory: '#F3F5F7', freeze: '#F3F4F6', accent: '#EDF4FA', neutral: '#F8F9FA',
};

/** Data-highway colour per role (Okabe-Ito / Nature royal blue). */
export const ROLE_WIRE: Record<SemanticRole, string> = {
  input: '#E69F00', encoder: '#123693', attention: '#123693', decoder: '#009E73', output: '#009E73',
  loss: '#D55E00', memory: '#0072B2', freeze: '#6B7280', accent: '#0072B2', neutral: '#123693',
};

export const TRACK_PALETTE = ['#123693', '#0072B2', '#E69F00', '#009E73', '#D55E00', '#8491B4'];

export const PLOT_PALETTE = ['#0072B2', '#E69F00', '#009E73', '#D55E00', '#8AD0F5', '#557793', '#CC79A7', '#A5A8AA'];
export const BASELINE_GREY = '#A5A8AA';
export const MISSING_CELL = '#D9DBDD';

/** Heatmap colour ramps, low → high. */
export const RAMPS = {
  diverging: ['#2166AC', '#F7F7F7', '#B2182B'],
  sequential: ['#F7FBFF', '#6BAED6', '#08306B'],
  viridis: ['#440154', '#21918C', '#FDE725'],
} as const;

export const GLYPH = {
  matrix: ['#D7E6F4', '#A2C9DD', '#4A90C4'],
  strip: ['#78D2AA', '#56B4E9', '#F39B7F'],
};

/** 4x4 pair-matrix pattern (indices into GLYPH.matrix), symmetric like a pair representation. */
export const MATRIX_CELLS = [
  [2, 1, 0, 0],
  [1, 2, 1, 0],
  [0, 1, 2, 1],
  [0, 0, 1, 2],
];
/** 1D token strip; -1 marks a masked (white) slot. */
export const STRIP_CELLS = [0, 0, 1, -1, 2, 1, -1, 0];
