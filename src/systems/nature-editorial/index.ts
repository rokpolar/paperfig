import type { DesignSystemEngine } from '../types';
import { enforceNatureStyle } from './enforcer';
import { layoutNature } from './layout';
import { renderNatureBody, renderNatureSvg } from './renderer';
import { FONT } from './tokens';

export const natureEditorialSystem: DesignSystemEngine = {
  id: 'nature-editorial',
  name: 'Nature editorial',
  description: 'Scientific journal editorial infographic: proportional modules, data highways, gridless plots.',
  references: ['AlphaFold 2 (Nature 2021)', 'AlphaFold 3 (Nature 2024)', 'MatterGen (Nature 2025)', 'scGPT (Nature Methods 2024)'],
  panelDefaults: {
    frame: 'none',
    labelStyle: 'lower-bold',
    labelPosition: 'top',
    gap: 28,
    fontFamily: FONT,
    background: '#FFFFFF',
    titleColor: '#000000',
    subtitleColor: '#111827',
    borderRadius: 0,
  },
  normalize: enforceNatureStyle,
  layout: layoutNature,
  renderBody: renderNatureBody,
  renderSvg: renderNatureSvg,
};
