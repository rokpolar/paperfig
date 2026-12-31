import type { DesignSystemEngine } from '../types';
import { normalizeCleanFlow } from './enforcer';
import { layoutCleanFlow } from './layout';
import { renderCleanBody, renderCleanSvg } from './renderer';
import { COLOR, FONT } from './tokens';

export const cleanFlowSystem: DesignSystemEngine = {
  id: 'clean-flow',
  name: 'Clean Flow',
  description:
    'Portfolio, engineering-blog and README diagrams: calm stage columns or tiers, aligned white cards, rounded orthogonal wires and minimal modern plots.',
  references: ['Anthropic Engineering Blog', 'Linear product and changelog graphics', 'Vercel documentation diagrams', 'Stripe Docs'],
  panelDefaults: {
    frame: 'none',
    labelStyle: 'none',
    labelPosition: 'top',
    gap: 32,
    fontFamily: FONT,
    background: COLOR.canvas,
    titleColor: COLOR.title,
    subtitleColor: COLOR.muted,
    borderRadius: 14,
    dividerColor: COLOR.stageBorder,
  },
  normalize: normalizeCleanFlow,
  layout: layoutCleanFlow,
  renderBody: renderCleanBody,
  renderSvg: renderCleanSvg,
};
