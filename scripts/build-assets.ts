/** Regenerates committed SVGs in docs/assets from examples/*.yaml. */
import fs from 'node:fs';
import path from 'node:path';
import { auditLayoutCollisions, layoutDiagram } from '../src/core/layout';
import { parseDiagramYaml } from '../src/core/parser';
import { ThemeId } from '../src/core/schema';
import { exportStandaloneSvg } from '../src/export/svg';

const root = path.resolve(import.meta.dirname, '..');

type Output = [file: string, theme?: ThemeId];
const lightDark = (base: string): Output[] => [
  [`${base}-light.svg`, 'github-light'],
  [`${base}-dark.svg`, 'github-dark'],
];

const ASSETS: Record<string, Output[]> = {
  'examples/system-ml-block.yaml': [['docs/assets/system-ml-block.svg']],
  'examples/system-ml-block-advanced.yaml': [['docs/assets/system-ml-block-advanced.svg']],
  'examples/system-systems-blueprint.yaml': [['docs/assets/system-systems-blueprint.svg']],
  'examples/system-systems-blueprint-advanced.yaml': [['docs/assets/system-systems-blueprint-advanced.svg']],
  'examples/system-nature-editorial.yaml': [['docs/assets/system-nature-editorial.svg']],
  'examples/system-nature-editorial-advanced.yaml': [['docs/assets/system-nature-editorial-advanced.svg']],
  'examples/system-clean-flow.yaml': [['docs/assets/system-clean-flow.svg']],
  'examples/multimodal-paper.yaml': [['docs/assets/multimodal-paper.svg']],
  'examples/ablation-plot.yaml': [['docs/assets/ablation-plot.svg']],
  'examples/neurips-composite.yaml': [['docs/assets/neurips-composite.svg']],
  'examples/paperfig-architecture.yaml': lightDark('docs/assets/paperfig-architecture'),
  'examples/readme-system-composite.yaml': lightDark('docs/assets/readme-system-composite'),
};

for (const [source, outputs] of Object.entries(ASSETS)) {
  const parsed = parseDiagramYaml(fs.readFileSync(path.join(root, source), 'utf-8'));
  if (!parsed.ok) throw new Error(`${source}: ${parsed.error}`);
  const layout = await layoutDiagram(parsed.spec);
  const issues = auditLayoutCollisions(layout).totalIssues;
  if (issues > 0) throw new Error(`${source}: ${issues} layout issue(s)`);
  for (const [file, themeOverride] of outputs) {
    fs.writeFileSync(path.join(root, file), exportStandaloneSvg(layout, { themeOverride }));
    console.log(`✓ ${file}`);
  }
}
