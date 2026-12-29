import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseDiagramYaml } from '../src/core/parser';
import { auditLayoutCollisions, layoutDiagram } from '../src/core/layout';
import { renderDiagramToSvg } from '../src/core/renderer';
import { scoreDiagramYaml } from '../src/core/scorer';
import { THEME_LIST } from '../src/core/themes';
import { assertPureSvg, parseOk } from './helpers';

const COMPOSITE_EXAMPLE = path.resolve('examples/neurips-composite.yaml');
const CLI = path.resolve('dist-cli/index.js');

const SIMPLE_MULTI_PANEL = `title: Multi-Panel Test
panelLayout:
  columns: 2
  gap: 20
  labelStyle: upper-paren
  frame: card
panels:
  - id: p_arch
    title: Pipeline
    nodes:
      - { id: a, label: Input, role: input }
      - { id: b, label: Encoder, role: encoder }
    edges:
      - { from: a, to: b, label: '$x$' }
  - id: p_bar
    title: Results
    plot:
      kind: bar
      width: 360
      height: 240
      yLabel: Score
      bars:
        - { label: Base, value: 72, role: input }
        - { label: Ours, value: 88, role: encoder, highlight: true }
`;

describe('multi-panel schema & warnings', () => {
  it('rejects mixing root nodes/plot with panels or empty panels', () => {
    const cases = [
      'panels: []',
      'panels:\n  - { title: Empty }',
      `nodes: [{ id: a, label: A }]\n${SIMPLE_MULTI_PANEL}`,
      `panels:
  - id: bad
    nodes: [{ id: a, label: A }]
    plot:
      kind: bar
      bars: [{ label: A, value: 1 }]`,
    ];
    for (const y of cases) {
      expect(parseDiagramYaml(y).ok, y).toBe(false);
    }
  });

  it('reports duplicate panel ids and inner-panel broken edge references as warnings', () => {
    const yaml = `panels:
  - id: dup
    nodes: [{ id: a, label: A }]
    edges: [{ from: a, to: missing }]
  - id: dup
    nodes: [{ id: b, label: B }]
`;
    const { warnings } = parseOk(yaml);
    expect(warnings.join('\n')).toMatch(/Duplicate panel id "dup"/);
    expect(warnings.join('\n')).toMatch(/\[panel dup\].*unknown target "missing"/);
  });
});

describe('multi-panel composition & SVG purity', () => {
  it('composes diagram + plot panels with unique scoped defs IDs across all 12 themes', async () => {
    const { spec, warnings } = parseOk(SIMPLE_MULTI_PANEL);
    expect(warnings).toEqual([]);
    const layout = await layoutDiagram(spec);
    expect(layout.panels?.panels).toHaveLength(2);
    expect(layout.panels?.panels[0].badge).toBe('(A)');
    expect(layout.panels?.panels[1].badge).toBe('(B)');
    expect(auditLayoutCollisions(layout).totalIssues).toBe(0);

    for (const theme of THEME_LIST) {
      const svg = renderDiagramToSvg(layout, { themeOverride: theme.id, cleanForExport: true });
      assertPureSvg(svg, layout.width, layout.height);
      expect(svg).toContain('(A)');
      expect(svg).toContain('(B)');
      expect(svg).not.toContain('data-pf-');
    }
  });

  it('supports colSpan, aligned row heights, and flagship neurips-composite.yaml with zero collisions', async () => {
    const yaml = fs.readFileSync(COMPOSITE_EXAMPLE, 'utf-8');
    const { spec, warnings } = parseOk(yaml);
    expect(warnings).toEqual([]);

    const layout = await layoutDiagram(spec);
    const panels = layout.panels!.panels;
    expect(panels).toHaveLength(3);
    expect(panels[0].colSpan).toBe(2);
    expect(panels[0].row).toBe(0);
    expect(panels[1].row).toBe(1);
    expect(panels[2].row).toBe(1);
    // Row 1 panels have aligned outer heights
    expect(panels[1].height).toBe(panels[2].height);
    // No collisions anywhere across all 3 panels
    const audit = auditLayoutCollisions(layout);
    expect(audit.totalIssues, JSON.stringify(audit)).toBe(0);

    const score = await scoreDiagramYaml(yaml);
    expect(score.total).toBeGreaterThanOrEqual(95);

    for (const theme of ['neurips', 'github-dark', 'ieee', 'vercel-dark'] as const) {
      const svg = renderDiagramToSvg(layout, { themeOverride: theme, cleanForExport: true });
      assertPureSvg(svg, layout.width, layout.height);
    }
  });

  it('audits and prefixes collisions inside individual panels', async () => {
    const overlapping = `panels:
  - id: bad_panel
    nodes:
      - { id: a, label: Node A, pos: [40, 40] }
      - { id: b, label: Node B, pos: [50, 45] }
`;
    const layout = await layoutDiagram(parseOk(overlapping).spec);
    const audit = auditLayoutCollisions(layout);
    expect(audit.nodeOverlaps.length).toBeGreaterThan(0);
    expect(audit.nodeOverlaps[0]).toMatch(/\[\(a\)\]/);
  });

  it('runs CLI check and build --readme-dual on composite example', () => {
    const checkOut = execFileSync(process.execPath, [CLI, 'check', COMPOSITE_EXAMPLE, '--json'], {
      encoding: 'utf-8',
    });
    const report = JSON.parse(checkOut);
    expect(report.ok).toBe(true);
    expect(report.counts.panels).toBe(3);
    expect(report.collisions.totalIssues).toBe(0);

    const dir = mkdtempSync(path.join(tmpdir(), 'paperfig-panels-'));
    try {
      execFileSync(
        process.execPath,
        [CLI, 'build', COMPOSITE_EXAMPLE, '--readme-dual', '--out', dir],
        { encoding: 'utf-8' }
      );
      const light = readFileSync(path.join(dir, 'neurips-composite-light.svg'), 'utf-8');
      const dark = readFileSync(path.join(dir, 'neurips-composite-dark.svg'), 'utf-8');
      expect(light).toContain('(a)');
      expect(dark).toContain('(c)');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
