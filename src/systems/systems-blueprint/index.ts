import type { DesignSystemEngine } from '../types';
import { normalizeSystemsBlueprintSpec } from './enforcer';
import { layoutSystemsBlueprint } from './layout';
import { renderSystemsBlueprintBody, renderSystemsBlueprintSvg } from './renderer';
import { SYS_PANEL_DEFAULTS } from './tokens';

export const systemsBlueprintSystem: DesignSystemEngine = {
  id: 'systems-blueprint',
  name: 'Systems & Hardware Schematic Blueprint',
  description:
    'Containment-first nested hardware/runtime enclosures, zero-gap flush storage strata, embedded slotted KV/block tables, strict 90° orthogonal bus wiring with circled execution step badges, top wire-semantics legend strips, and print-safe hatched IEEE/USENIX plots.',
  references: [
    'vLLM (ACM SOSP 2023)',
    'MetaDB (USENIX NSDI 2027)',
    'In-Network Aggregation (USENIX NSDI 2027)',
    'Mooncake (USENIX FAST 2025)',
    'DistServe (USENIX OSDI 2024)',
    'FlashInfer (2025) & IEEE Trans. Computers',
  ],
  panelDefaults: SYS_PANEL_DEFAULTS,
  normalize: normalizeSystemsBlueprintSpec,
  layout: layoutSystemsBlueprint,
  renderBody: renderSystemsBlueprintBody,
  renderSvg: renderSystemsBlueprintSvg,
};

export * from './tokens';
export { normalizeSystemsBlueprintSpec } from './enforcer';
export { layoutSystemsBlueprint } from './layout';
export { layoutSystemsPlot, renderSystemsPlotBody } from './plot';
export { renderSystemsBlueprintBody, renderSystemsBlueprintSvg } from './renderer';
