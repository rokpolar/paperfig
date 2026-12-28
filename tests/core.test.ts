import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  addNodeToYaml,
  clearAllManualPositionsInYaml,
  deleteNodeFromYaml,
  parseDiagramYaml,
  updateNodePositionInYaml,
  updateNodePropsInYaml,
} from '../src/core/parser';
import { auditLayoutCollisions, layoutDiagram } from '../src/core/layout';
import { renderDiagramToSvg } from '../src/core/renderer';
import { renderLatexToPureSvg } from '../src/core/math';
import {
  exportGithubReadmeBundle,
  exportStandaloneSvg,
  generateLatexFigureSnippet,
} from '../src/export/svg';
import { THEME_LIST } from '../src/core/themes';

const EXAMPLE_FILES = ['examples/multimodal-paper.yaml', 'examples/paperfig-architecture.yaml'];
const readExample = (rel: string) => fs.readFileSync(path.resolve(rel), 'utf-8');

describe('PaperFig YAML parser & bidirectional AST updates', () => {
  it('parses valid YAML and preserves comments when updating node positions', () => {
    const src = `# Top comment stays intact
title: Test Arch
nodes:
  - id: a
    label: Encoder
    role: encoder
  - id: b
    label: Decoder
    role: decoder
edges:
  - { from: a, to: b }
`;
    const parsed = parseDiagramYaml(src);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.spec.nodes).toHaveLength(2);
    expect(parsed.warnings).toHaveLength(0);

    const moved = updateNodePositionInYaml(src, 'a', [120, 48]);
    expect(moved).toContain('# Top comment stays intact');
    expect(moved).toContain('pos: [120, 48]');

    const parsedMoved = parseDiagramYaml(moved);
    expect(parsedMoved.ok).toBe(true);
    if (parsedMoved.ok) {
      expect(parsedMoved.spec.nodes[0].pos).toEqual([120, 48]);
    }

    const cleared = clearAllManualPositionsInYaml(moved);
    expect(cleared).not.toContain('pos:');
  });

  it('adds, updates, and deletes nodes cleanly in YAML AST', () => {
    const src = readExample(EXAMPLE_FILES[0]);
    const withNew = addNodeToYaml(src, {
      id: 'extra_block',
      label: 'LoRA Adapter',
      role: 'accent',
      shape: 'rounded',
    });
    const updated = updateNodePropsInYaml(withNew, 'extra_block', { badge: 'r=16' });
    const parsed = parseDiagramYaml(updated);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      const node = parsed.spec.nodes.find((n) => n.id === 'extra_block');
      expect(node?.badge).toBe('r=16');
    }

    const removed = deleteNodeFromYaml(updated, 'extra_block');
    const parsedAfter = parseDiagramYaml(removed);
    expect(parsedAfter.ok).toBe(true);
    if (parsedAfter.ok) {
      expect(parsedAfter.spec.nodes.find((n) => n.id === 'extra_block')).toBeUndefined();
    }
  });

  it('reports syntax errors and unknown reference warnings', () => {
    const bad = parseDiagramYaml('nodes:\n  - id: [broken');
    expect(bad.ok).toBe(false);

    const warnYaml = `nodes:
  - id: a
    label: A
    group: missing_group
edges:
  - { from: a, to: nonexistent }
`;
    const parsedWarn = parseDiagramYaml(warnYaml);
    expect(parsedWarn.ok).toBe(true);
    if (parsedWarn.ok) {
      expect(parsedWarn.warnings.length).toBeGreaterThanOrEqual(2);
    }
  });
});

describe('Pure-SVG LaTeX math & rendering purity', () => {
  it('renders LaTeX equations to pure SVG paths without foreignObject or script', () => {
    const math = renderLatexToPureSvg('\\mathcal{L}_{\\text{CE}} + \\lambda \\|x - \\hat{x}\\|_2^2', 13);
    expect(math.width).toBeGreaterThan(20);
    expect(math.height).toBeGreaterThan(8);
    expect(math.innerMarkup).toContain('<path');
    expect(math.innerMarkup).not.toContain('<foreignObject');
    expect(math.innerMarkup).not.toContain('<script');
  });

  it('renders every example across every theme as 100% GitHub-safe pure SVG', async () => {
    for (const file of EXAMPLE_FILES) {
      const parsed = parseDiagramYaml(readExample(file));
      expect(parsed.ok).toBe(true);
      if (!parsed.ok) continue;

      const layout = await layoutDiagram(parsed.spec);
      expect(layout.width).toBeGreaterThan(200);
      expect(layout.height).toBeGreaterThan(100);
      expect(layout.nodes.length).toBe(parsed.spec.nodes.length);

      const collisions = auditLayoutCollisions(layout);
      expect(collisions.totalIssues, `Example ${file} had collisions`).toBe(0);

      for (const theme of THEME_LIST) {
        const svg = exportStandaloneSvg(layout, { themeOverride: theme.id });
        expect(svg).toContain('<svg xmlns="http://www.w3.org/2000/svg"');
        expect(svg).toContain('</svg>');
        expect(svg).not.toContain('<foreignObject');
        expect(svg).not.toContain('<script');
      }
    }
  });

  it('dynamically expands group bounds when a child node has a manual pos override', async () => {
    const base = `groups:
  - id: g1
    label: Block
nodes:
  - id: n1
    label: Inside
    group: g1
    pos: [500, 300]
`;
    const parsed = parseDiagramYaml(base);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;

    const layout = await layoutDiagram(parsed.spec);
    const node = layout.nodeMap.get('n1')!;
    const group = layout.groupMap.get('g1')!;

    expect(group.x).toBeLessThan(node.x);
    expect(group.y).toBeLessThan(node.y);
    expect(group.x + group.width).toBeGreaterThan(node.x + node.width);
    expect(group.y + group.height).toBeGreaterThan(node.y + node.height);
  });

  it('generates GitHub Light+Dark README bundle and LaTeX figure snippet', async () => {
    const parsed = parseDiagramYaml(readExample(EXAMPLE_FILES[0]));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;

    const layout = await layoutDiagram(parsed.spec);
    const gh = exportGithubReadmeBundle(layout, { basePath: 'docs/assets', name: 'arch' });

    expect(gh.lightFilename).toBe('arch-light.svg');
    expect(gh.darkFilename).toBe('arch-dark.svg');
    expect(gh.lightSvg).toContain('#FFFFFF');
    expect(gh.darkSvg).toContain('#0D1117');
    expect(gh.markdownSnippet).toContain('prefers-color-scheme: dark');
    expect(gh.markdownSnippet).toContain('./docs/assets/arch-dark.svg');

    const latex = generateLatexFigureSnippet(layout, 'figures/arch.pdf');
    expect(latex).toContain('\\includegraphics[width=\\linewidth]{figures/arch.pdf}');
    expect(latex).toContain('\\caption{');
  });

  it('produces interactive SVG attributes when cleanForExport is false and strips them when true', async () => {
    const parsed = parseDiagramYaml(readExample(EXAMPLE_FILES[1]));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const layout = await layoutDiagram(parsed.spec);

    const interactive = renderDiagramToSvg(layout, { interactive: true, cleanForExport: false });
    const clean = renderDiagramToSvg(layout, { interactive: false, cleanForExport: true });

    expect(interactive).toContain('data-pf-type="node"');
    expect(clean).not.toContain('data-pf-type=');
  });
});
