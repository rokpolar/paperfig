import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { auditVisualizationCorrectness } from '../src/core/correctness';
import { auditLayoutCollisions, layoutDiagram } from '../src/core/layout';
import { exportStandaloneSvg } from '../src/export/svg';
import { exportVectorPdf } from '../src/export/pdf';
import { assertPureSvg, parseOk } from './helpers';

describe('Scientific visualization correctness audit (figure-style + WritingAIPaper)', () => {
  it('flags filled bars on a log-scaled value axis (vertical and horizontal) as a hard violation', () => {
    const { spec } = parseOk(`
system: nature-editorial
plot:
  kind: bar
  yScale: log
  bars:
    - { label: AF3, value: 80 }
    - { label: Vina, value: 20 }
`);
    const report = auditVisualizationCorrectness(spec);
    expect(report.violations.length).toBe(1);
    expect(report.violations[0]).toMatch(/log-scaled value axis/i);

    const { spec: horizSpec } = parseOk(`
system: ml-block
plot:
  kind: bar
  orientation: horizontal
  yScale: log
  bars:
    - { label: AF3, value: 80 }
    - { label: Vina, value: 20 }
`);
    const horizReport = auditVisualizationCorrectness(horizSpec);
    expect(horizReport.violations.length).toBe(1);
    expect(horizReport.violations[0]).toMatch(/log-scaled value axis/i);
  });

  it('flags asymmetric or one-sided diverging heatmap valueDomain as a hard violation', () => {
    const { spec } = parseOk(`
system: nature-editorial
plot:
  kind: heatmap
  palette: diverging
  valueDomain: [-0.2, 1.0]
  rows: [A, B]
  cols: [A, B]
  values:
    - [1.0, -0.2]
    - [-0.2, 1.0]
`);
    const report = auditVisualizationCorrectness(spec);
    expect(report.violations.length).toBe(1);
    expect(report.violations[0]).toMatch(/semantic 0/i);

    const { spec: oneSided } = parseOk(`
system: nature-editorial
plot:
  kind: heatmap
  palette: diverging
  valueDomain: [0, 1]
  rows: [A, B]
  cols: [A, B]
  values:
    - [1.0, 0.2]
    - [0.2, 1.0]
`);
    expect(auditVisualizationCorrectness(oneSided).violations.length).toBe(1);
  });

  it('accepts symmetric diverging heatmap valueDomain cleanly', () => {
    const { spec } = parseOk(`
system: nature-editorial
plot:
  kind: heatmap
  palette: diverging
  valueDomain: [-1, 1]
  rows: [A, B]
  cols: [A, B]
  values:
    - [1.0, -0.4]
    - [-0.4, 1.0]
`);
    const report = auditVisualizationCorrectness(spec);
    expect(report.violations).toEqual([]);
  });

  it('suggests fixes for red-green custom colors, generic comparators, hype words, and annotation clutter', () => {
    const { spec } = parseOk(`
title: Revolutionary Next-Gen Pipeline
system: ml-block
plot:
  kind: bar
  bars:
    - { label: Baseline 1, value: 40, color: "#D62728" }
    - { label: Previous, value: 52, color: "#2CA02C" }
  annotations:
    - { x: "Baseline 1", y: 40, text: "n1" }
    - { x: "Baseline 1", y: 42, text: "n2" }
    - { x: "Baseline 1", y: 44, text: "n3" }
    - { x: "Baseline 1", y: 46, text: "n4" }
    - { x: "Previous", y: 52, text: "n5" }
    - { x: "Previous", y: 54, text: "n6" }
    - { x: "Previous", y: 56, text: "n7" }
`);
    const report = auditVisualizationCorrectness(spec);
    expect(report.violations).toEqual([]);
    expect(report.suggestions.some((s) => /red\/green/i.test(s))).toBe(true);
    expect(report.suggestions.some((s) => /Generic comparator/i.test(s))).toBe(true);
    expect(report.suggestions.some((s) => /promotional buzzword/i.test(s))).toBe(true);
    expect(report.suggestions.some((s) => /narrative annotations/i.test(s))).toBe(true);
  });

  it('fails CLI paperfig check --json when correctnessAudit has hard violations', () => {
    const cli = path.resolve('dist-cli/index.js');
    if (!fs.existsSync(cli)) return;
    const tmpFile = path.join(os.tmpdir(), `pf-logbar-${Date.now()}.yaml`);
    fs.writeFileSync(
      tmpFile,
      `system: nature-editorial\nplot:\n  kind: bar\n  yScale: log\n  bars:\n    - { label: AF3, value: 80 }\n    - { label: Vina, value: 20 }\n`
    );
    let stdout = '';
    let exitCode = 0;
    try {
      stdout = execFileSync(process.execPath, [cli, 'check', tmpFile, '--json'], { encoding: 'utf-8' });
    } catch (err: any) {
      exitCode = err.status ?? 1;
      stdout = String(err.stdout ?? '');
    } finally {
      fs.unlinkSync(tmpFile);
    }
    expect(exitCode).toBe(1);
    const json = JSON.parse(stdout);
    expect(json.ok).toBe(false);
    expect(json.correctnessAudit.violations.length).toBeGreaterThan(0);
  });
});

describe('Multi-panel Color Threading, upright better cues, and zero-value bar stubs', () => {
  it('automatically threads identical colors across panels even when series order is reversed', async () => {
    const { spec } = parseOk(`
system: nature-editorial
panelLayout:
  columns: 2
panels:
  - id: p1
    title: Throughput comparison
    plot:
      kind: line
      xLabel: Batch size
      yLabel: Tokens/s
      better: higher
      series:
        - name: DisaggPool
          points: [{ x: 1, y: 120 }, { x: 8, y: 840 }]
        - name: vLLM
          points: [{ x: 1, y: 95 }, { x: 8, y: 540 }]
  - id: p2
    title: Tail latency comparison
    plot:
      kind: line
      xLabel: Batch size
      yLabel: P99 TTFT (ms)
      better: lower
      series:
        - name: vLLM
          points: [{ x: 1, y: 45 }, { x: 8, y: 210 }]
        - name: DisaggPool
          points: [{ x: 1, y: 38 }, { x: 8, y: 88 }]
`);
    const layout = await layoutDiagram(spec);
    expect(auditLayoutCollisions(layout)).toMatchObject({ totalIssues: 0 });
    const p1Plot = layout.panels!.panels[0].layout.spec.plot!;
    const p2Plot = layout.panels!.panels[1].layout.spec.plot!;
    // Both panels receive the exact same canonical slot indices
    expect(p1Plot.entitySlots).toEqual({ DisaggPool: 0, vLLM: 1 });
    expect(p2Plot.entitySlots).toEqual({ DisaggPool: 0, vLLM: 1 });

    const svg = exportStandaloneSvg(layout);
    assertPureSvg(svg, layout.width, layout.height);
    expect(svg).toContain('higher is better');
    expect(svg).toContain('lower is better');

    const { buffer } = await exportVectorPdf(layout);
    expect(buffer.subarray(0, 5).toString('ascii')).toBe('%PDF-');
  });

  it('honors explicit root entityColors across diagram and plot panels and standalone specs', async () => {
    const { spec } = parseOk(`
system: systems-blueprint
entityColors:
  DisaggPool: "#1F5AA6"
  vLLM: "#D97706"
panelLayout:
  columns: 2
panels:
  - id: arch
    title: Disaggregated Topology
    nodes:
      - { id: dp, label: DisaggPool }
      - { id: vl, label: vLLM }
    edges:
      - { from: dp, to: vl }
  - id: p2
    title: Throughput
    plot:
      kind: bar
      yLabel: Req/s
      better: higher
      bars:
        - { label: vLLM, value: 18 }
        - { label: DisaggPool, value: 34 }
`);
    const layout = await layoutDiagram(spec);
    expect(auditLayoutCollisions(layout)).toMatchObject({ totalIssues: 0 });
    const svg = exportStandaloneSvg(layout);
    assertPureSvg(svg, layout.width, layout.height);
    expect(svg).toContain('#1F5AA6');
    expect(svg).toContain('#D97706');
    expect(svg).toContain('higher is better');

    // Standalone plot also honors root entityColors and sanitizes rgba()/alpha hex/currentColor
    const { spec: standaloneSpec } = parseOk(`
system: nature-editorial
entityColors:
  Ours: "rgba(31, 90, 166, 0.8)"
  constructor: "#D97706CC"
  Other: "currentColor"
plot:
  kind: bar
  yLabel: Score
  bars:
    - { label: Ours, value: 84 }
    - { label: constructor, value: 62 }
    - { label: Other, value: 50 }
`);
    const sLayout = await layoutDiagram(standaloneSpec);
    const sSvg = exportStandaloneSvg(sLayout);
    assertPureSvg(sSvg, sLayout.width, sLayout.height);
    expect(sSvg).toContain('#1f5aa6');
    expect(sSvg).toContain('#D97706');
  });

  it('allocates non-colliding slots for unshared local entities in partially overlapping panels', async () => {
    const { spec } = parseOk(`
system: nature-editorial
panelLayout:
  columns: 2
panels:
  - id: p1
    title: Panel 1
    plot:
      kind: line
      series:
        - name: LocalA
          points: [{ x: 1, y: 10 }, { x: 2, y: 20 }]
        - name: SharedB
          points: [{ x: 1, y: 15 }, { x: 2, y: 25 }]
  - id: p2
    title: Panel 2
    plot:
      kind: line
      series:
        - name: SharedB
          points: [{ x: 1, y: 5 }, { x: 2, y: 8 }]
        - name: LocalC
          points: [{ x: 1, y: 9 }, { x: 2, y: 12 }]
`);
    const layout = await layoutDiagram(spec);
    const p1Slots = layout.panels!.panels[0].layout.spec.plot!.entitySlots!;
    const p2Slots = layout.panels!.panels[1].layout.spec.plot!.entitySlots!;
    // SharedB gets identical slot across both panels, and LocalA/LocalC never collide with SharedB
    expect(p1Slots.SharedB).toBe(p2Slots.SharedB);
    expect(p1Slots.LocalA).not.toBe(p1Slots.SharedB);
    expect(p2Slots.LocalC).not.toBe(p2Slots.SharedB);
  });

  it.each(['ml-block', 'systems-blueprint', 'nature-editorial', 'clean-flow'] as const)(
    'renders upright better cue cleanly alongside significance brackets and visible zero-value bar stub in %s',
    async (sysId) => {
      const { spec } = parseOk(`
system: ${sysId}
plot:
  kind: bar
  yLabel: Error rate (%)
  better: lower
  bars:
    - { label: Ours, value: 0, highlight: true }
    - { label: ResNet-50, value: 12.4 }
    - { label: ViT-B, value: 8.1 }
  significance:
    - { from: Ours, to: ResNet-50, label: "***" }
`);
      const layout = await layoutDiagram(spec);
      expect(auditLayoutCollisions(layout)).toMatchObject({ totalIssues: 0 });
      const svg = exportStandaloneSvg(layout);
      assertPureSvg(svg, layout.width, layout.height);
      expect(svg).toContain('lower is better');
      expect(svg).toMatch(/height="(?:1\.5|1\.8|2)"/);
    }
  );
});
