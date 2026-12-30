import type { DesignSystemEngine } from '../types';
import { normalizeSpec } from './enforcer';
import { layoutMlBlock } from './layout';
import { renderBody, renderSvg } from './renderer';
import { FONT, TEXT } from './tokens';

export const mlBlockSystem: DesignSystemEngine = {
  id: 'ml-block',
  name: 'ML Block',
  description: 'Deep learning architecture block diagrams: locked-width layer stacks, residual rails and conditioning buses.',
  references: [
    'Peebles & Xie, DiT (arXiv 2212.09748), Fig. 3',
    'Vaswani et al., Attention Is All You Need (arXiv 1706.03762), Fig. 1',
    'DeepSeek-V3 Technical Report (arXiv 2412.19437), Fig. 2',
    'Wang et al., VGGT, Fig. 2',
    'Esser et al., Stable Diffusion 3 (arXiv 2403.03206), Fig. 2',
  ],
  panelDefaults: {
    frame: 'none',
    labelStyle: 'lower-paren',
    labelPosition: 'bottom',
    gap: 28,
    fontFamily: FONT,
    background: '#FFFFFF',
    titleColor: TEXT,
    subtitleColor: '#4B5563',
    borderRadius: 0,
  },
  normalize: normalizeSpec,
  layout: layoutMlBlock,
  renderBody,
  renderSvg,
};
