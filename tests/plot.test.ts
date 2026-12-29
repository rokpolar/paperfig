import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { auditLayoutCollisions, layoutDiagram, rectsOverlap } from '../src/core/layout';
import { parseDiagramYaml } from '../src/core/parser';
import { renderPlotBodySvg } from '../src/core/plot';
import { renderDiagramToSvg } from '../src/core/renderer';
import { scoreDiagramYaml } from '../src/core/scorer';
import { getTheme, THEME_LIST } from '../src/core/themes';
import { assertPureSvg, parseOk } from './helpers';

const example = 'examples/ablation-plot.yaml';
const grouped = readFileSync(example, 'utf8');
const bar = `
title: 'Effect of $k$'
subtitle: 'Model $M_1$'
caption: 'Each run uses $n=10$ samples.'
plot:
  kind: bar
  xLabel: 'Ablation $i$'
  yLabel: 'Change $\\Delta$'
  yUnit: '%'
  yFormat: 1f
  bars:
    - { label: 'No $A$', value: -3, error: 0.5 }
    - { label: Full, value: 7, role: decoder, valueLabel: '$+7$', highlight: true }
  annotations: [{ x: Full, y: 8, text: 'Best $M$', dx: 40, role: attention }]
`;
const horizontal = bar.replace('kind: bar', 'kind: bar\n  orientation: horizontal');
const line = `
plot:
  kind: line
  xScale: log
  yScale: log
  xUnit: s
  legend: right
  baseline: { axis: x, value: 10, style: dotted, label: 'Budget $B$' }
  series:
    - name: 'Fit $f(x)$'
      points:
        - { x: 1, y: 5, band: [3, 7] }
        - { x: 10, y: 12, band: [9, 15] }
        - { x: 100, y: 55, band: [45, 65] }
    - name: 'Prior $p$'
      points: [{ x: 1, y: 2 }, { x: 100, y: 10, error: 1 }]
`;
const scatter = `
plot:
  kind: scatter
  xDomain: [0, 10]
  yDomain: [0, 10]
  legend: inside-bl
  series:
    - name: Frontier
      connect: true
      marker: diamond
      points:
        - { x: 0, y: 5, label: 'Model $A$' }
        - { x: 5, y: 6, label: B, highlight: true }
        - { x: 5.1, y: 6.1, label: C, size: 6 }
        - { x: 10, y: 10, label: D }
    - name: Other
      points: [{ x: 4.95, y: 5.92, label: E }, { x: 9, y: 4 }]
`;
const layoutOf = (yaml: string) => layoutDiagram(parseOk(yaml).spec);

describe('native scientific plots', () => {
  it.each(Object.entries({ bar, horizontal, grouped, line, scatter }))('%s renders across every theme', async (_, yaml) => {
    const layout = await layoutOf(yaml);
    expect(layout.plot).toBeDefined();
    expect(layout.nodes.concat()).toEqual([]);
    expect(layout.edges).toEqual([]);
    expect(layout.groups).toEqual([]);
    expect(layout.nodeMap.size + layout.groupMap.size).toBe(0);
    expect(auditLayoutCollisions(layout)).toMatchObject({ totalIssues: 0 });
    for (const theme of THEME_LIST) {
      const svg = renderDiagramToSvg(layout, { themeOverride: theme.id });
      assertPureSvg(svg, layout.width, layout.height);
      expect(svg).not.toContain('$');
      expect(svg).toContain('scale(');
      expect(svg).toContain(`pf-${theme.id}-plot-clip`);
    }
  });

  it('swaps the category and value axes, including error caps and custom labels', async () => {
    const a = (await layoutOf(bar)).plot!;
    const b = (await layoutOf(horizontal)).plot!;
    expect(a.bars[0].x).toBeLessThan(a.bars[1].x);
    expect(b.bars[0].y).toBeLessThan(b.bars[1].y);
    for (const plot of [a, b]) {
      expect(plot.errors.match(/M/g)).toHaveLength(3);
      expect(plot.labels.filter(l => l.kind === 'value').map(l => l.text)).toEqual(['-3.0%', '$+7$']);
      expect(plot.bars[1].highlight).toBe(true);
    }
  });

  it('measures rotated categorical ticks and handles string x positions', async () => {
    const layout = await layoutOf(`plot:
  kind: line
  width: 250
  series:
    - name: Accuracy
      points:
        - { x: Without augmentation, y: 3 }
        - { x: With augmentation and dropout, y: 4 }
        - { x: Full recipe, y: 5 }
`);
    expect(renderDiagramToSvg(layout)).toContain('rotate(-45');
    expect(auditLayoutCollisions(layout).totalIssues).toBe(0);
    expect(layout.plot!.symbols[1].x).toBeCloseTo(layout.plot!.area.x + layout.plot!.area.width / 2);
  });

  it('spaces decades uniformly and encodes line styles, uncertainty and the x reference', async () => {
    const layout = await layoutOf(line);
    const svg = renderDiagramToSvg(layout);
    const [a, b, c] = layout.plot!.symbols;
    expect(b.x - a.x).toBeCloseTo(c.x - b.x);
    expect(svg).toContain('fill-opacity="0.16"');
    expect(svg).toContain('stroke-dasharray="7 4"');
    expect(svg).toContain('stroke-dasharray="1 4"');
    expect(svg).toContain('>100s<');
  });

  it('routes the requested frontier and keeps labels away from all markers', async () => {
    const plot = (await layoutOf(scatter)).plot!;
    expect(plot.traces[0].line.match(/L/g)).toHaveLength(3);
    expect(plot.traces[1].line).toBe('');
    const labels = plot.labels.filter(l => l.kind === 'point');
    expect(labels).toHaveLength(5);
    for (const l of labels) for (const { x, y, radius: r } of plot.symbols) {
      expect(rectsOverlap(l, { x: x-r, y: y-r, width: r*2, height: r*2 })).toBe(false);
    }
  });

  it('audits real label bounds and reports injected clipping and overlaps', async () => {
    const layout = await layoutOf(scatter);
    const [a, b] = layout.plot!.labels.filter(l => l.kind === 'point');
    Object.assign(b, { x: a.x, y: a.y });
    const tick = layout.plot!.labels.find(l => l.kind === 'tick')!;
    tick.y = -1;
    const report = auditLayoutCollisions(layout);
    expect(report.clippedLabels).toEqual([tick.text]);
    expect(report.labelLabelOverlaps).toHaveLength(1);
    expect(report.totalIssues).toBe(2);
  });

  it('embeds two bodies or two complete patterned figures without ID collisions', async () => {
    const layout = await layoutOf(grouped);
    const t = getTheme('blueprint');
    for (const bodyOnly of [true, false]) {
      const pair = ['a','b'].map(idPrefix => bodyOnly ? renderPlotBodySvg(layout.plot!, t, idPrefix) :
        renderDiagramToSvg(layout, { themeOverride: t.id, idPrefix })).join('');
      expect(pair.includes('Retrieval helps')).toBe(!bodyOnly);
      assertPureSvg(`<svg viewBox="0 0 1600 500">${pair}</svg>`, 1600, 500);
    }
  });

  it.each([
    ['{}', /node.*plot/],
    ['nodes: []', /node.*plot/],
    [bar + 'nodes: [{ id: a, label: A }]', /plot.*nodes/],
    ['plot: { kind: bar, bars: [] }', /bars/],
    ['plot: { kind: grouped-bar, categories: [], series: [] }', /categories/],
    ['plot: { kind: grouped-bar, categories: [x], series: [{ name: N, values: [1, 2] }] }', /match/],
    ['plot: { kind: line, series: [] }', /series/],
    ['plot: { kind: scatter, series: [{ name: S, points: [] }] }', /points/],
    [line.replace('x: 1,', 'x: 0,'), /x log/],
    [line.replace('yScale: log', 'yScale: log\n  yDomain: [0, 10]'), /y log/],
    [line.replace('[3, 7]', '[-1, 7]'), /y log/],
    [bar.replace('kind: bar', 'kind: bar\n  yScale: log'), /y log/],
    [scatter.replace('[0, 10]', '[10, 10]'), /increasing/],
  ])('rejects invalid input %#', (yaml, message) => {
    expect(parseDiagramYaml(yaml as string)).toMatchObject({ ok: false, error: expect.stringMatching(message) });
  });

  it('scores and exports the example through the CLI', async () => {
    const score = await scoreDiagramYaml(grouped);
    expect(score.hasMath).toBe(true);
    expect(score.total).toBeGreaterThanOrEqual(90);
    const dir = mkdtempSync('node_modules/.plot-test-');
    const cli = (...args: string[]) => execFileSync(process.execPath, ['--import', 'tsx', 'src/cli/index.ts', ...args], { encoding: 'utf8' });
    try {
      const report = JSON.parse(cli('check', example, '--json'));
      expect(report).toMatchObject({ ok: true, score: score.total, collisions: { totalIssues: 0 } });
      const file = join(dir, 'print.svg');
      expect(cli('build', example, '-o', file, '--theme', 'ieee', '--transparent', '--latex')).toContain('\\includegraphics');
      const svg = readFileSync(file, 'utf8');
      assertPureSvg(svg, report.dimensions.width, report.dimensions.height);
      expect(svg).toContain('pf-ieee-plot-clip');
      expect(svg).not.toContain('<rect x="0" y="0"');
      cli('build', example, '--readme-dual', '-o', dir);
      for (const mode of ['light','dark']) {
        expect(readFileSync(join(dir, 'ablation-plot-' + mode + '.svg'), 'utf8')).toContain('pf-github-' + mode + '-plot-clip');
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 15000);
});
