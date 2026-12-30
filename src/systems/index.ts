import type { DesignSystemEngine, DesignSystemId } from './types';
import { mlBlockSystem } from './ml-block';
import { systemsBlueprintSystem } from './systems-blueprint';
import { natureEditorialSystem } from './nature-editorial';

export type {
  DesignSystemEngine,
  DesignSystemId,
  StyleAuditReport,
  SystemPanelDefaults,
  SystemRenderOptions,
} from './types';

export const DESIGN_SYSTEMS: Record<DesignSystemId, DesignSystemEngine> = {
  'ml-block': mlBlockSystem,
  'systems-blueprint': systemsBlueprintSystem,
  'nature-editorial': natureEditorialSystem,
};

export const DESIGN_SYSTEM_LIST: DesignSystemEngine[] = [
  mlBlockSystem,
  systemsBlueprintSystem,
  natureEditorialSystem,
];

export function getDesignSystem(id: DesignSystemId): DesignSystemEngine {
  return DESIGN_SYSTEMS[id];
}
