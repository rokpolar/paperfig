import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { auditLayoutCollisions, layoutDiagram } from '../src/core/layout';
import { exportStandaloneSvg } from '../src/export/svg';
import { exportVectorPdf } from '../src/export/pdf';
import { DESIGN_SYSTEM_LIST, getDesignSystem } from '../src/systems';
import { assertPureSvg, parseOk } from './helpers';

const SLOP_POLLUTED_YAML = `
title: Revolutionary System Architecture
subtitle: Next-gen blazing fast cloud AI pipeline
cardStyle: left-accent
direction: LR
groups:
  - { id: g1, label: Core Engine, badge: New, role: encoder }
nodes:
  - id: a
    label: Input Encoder
    icon: cpu
    badge: Frozen
    tags: [fast, v2, cloud]
    shape: pill
    role: input
    group: g1
  - id: b
    label: Attention Core
    icon: brain
    shape: rounded
    role: attention
    group: g1
  - id: c
    label: Output Head
    icon: rocket
    tags: [sota]
    shape: rounded
    role: output
edges:
  - { from: a, to: b, curve: curved, arc: 40 }
  - { from: b, to: c }
`;

describe('3 completely isolated academic design systems', () => {
  it('registers ml-block, systems-blueprint, nature-editorial, and clean-flow independently', () => {
    expect(DESIGN_SYSTEM_LIST.map((s) => s.id)).toEqual([
      'ml-block',
      'systems-blueprint',
      'nature-editorial',
      'clean-flow',
    ]);
    for (const s of DESIGN_SYSTEM_LIST) {
      expect(s.references.length).toBeGreaterThanOrEqual(3);
      expect(getDesignSystem(s.id)).toBe(s);
    }
  });

  it.each([
    ['examples/system-ml-block.yaml', 'ml-block', 'neurips-text'],
    ['examples/system-systems-blueprint.yaml', 'systems-blueprint', 'double-col'],
    ['examples/system-nature-editorial.yaml', 'nature-editorial', 'nature-double'],
    ['examples/system-clean-flow.yaml', 'clean-flow', 'auto'],
  ] as const)('flagship %s passes zero-collision, pure-SVG, determinism, and PDF export', async (file, expectedSys, expectedWidthMode) => {
    const yaml = fs.readFileSync(path.resolve(file), 'utf-8');
    const { spec, warnings } = parseOk(yaml);
    expect(warnings).toEqual([]);
    expect(spec.system).toBe(expectedSys);

    const layout = await layoutDiagram(spec);
    expect(layout.system).toBe(expectedSys);
    expect(auditLayoutCollisions(layout)).toMatchObject({ totalIssues: 0 });
    expect(layout.styleAudit?.violations ?? []).toEqual([]);

    const svg = exportStandaloneSvg(layout);
    assertPureSvg(svg, layout.width, layout.height);

    // Determinism across repeated runs
    const again = await layoutDiagram(spec);
    expect(exportStandaloneSvg(again)).toBe(svg);

    // True vector PDF export with venue width preset
    const { buffer, page } = await exportVectorPdf(layout);
    expect(buffer.subarray(0, 5).toString('ascii')).toBe('%PDF-');
    expect(page.mode).toBe(expectedWidthMode);
  });

  it('produces unmistakably distinct structural designs on the exact same input YAML', async () => {
    const yaml = fs.readFileSync(path.resolve('examples/neurips-composite.yaml'), 'utf-8');
    const { spec } = parseOk(yaml);

    const mlLayout = await layoutDiagram({ ...spec, system: 'ml-block' });
    const sysLayout = await layoutDiagram({ ...spec, system: 'systems-blueprint' });
    const natLayout = await layoutDiagram({ ...spec, system: 'nature-editorial' });

    for (const l of [mlLayout, sysLayout, natLayout]) {
      expect(auditLayoutCollisions(l)).toMatchObject({ totalIssues: 0 });
      assertPureSvg(exportStandaloneSvg(l), l.width, l.height);
    }

    const mlSvg = exportStandaloneSvg(mlLayout);
    const sysSvg = exportStandaloneSvg(sysLayout);
    const natSvg = exportStandaloneSvg(natLayout);

    // Distinct dimensions (completely different layout geometry — NOT just color swaps!)
    expect(mlLayout.width).not.toBe(sysLayout.width);
    expect(sysLayout.width).not.toBe(natLayout.width);

    // Distinct typography & graphic signatures:
    // ml-block: Seaborn darkgrid (#EFEFF4 / #F4F5F8) + borderless pastel pills
    expect(mlSvg).toContain('#F4F5F8');
    expect(mlSvg).toContain('#EFEFF4');
    // systems-blueprint: Times serif + sharp 0px black ink + hatched bars + bottom (a)/(b)
    expect(sysSvg).toContain('Times New Roman');
    expect(sysSvg).toContain('patternTransform="rotate(45)"');
    expect(sysLayout.panels!.labelPosition).toBe('bottom');
    // nature-editorial: Helvetica + 0.7px hairlines + frameless bold lowercase a/b/c
    expect(natSvg).toContain('Helvetica');
    expect(natSvg).toContain('stroke-width="0.7"');
    expect(natLayout.panels!.labelStyle).toBe('lower-bold');
    expect(natLayout.panels!.frame).toBe('none');
  });

  it.each(['ml-block', 'systems-blueprint', 'nature-editorial', 'clean-flow'] as const)(
    'deterministically strips AI/SaaS slop in %s regardless of input YAML quality',
    async (sysId) => {
      const { spec } = parseOk(SLOP_POLLUTED_YAML);
      const layout = await layoutDiagram({ ...spec, system: sysId });
      expect(layout.styleAudit?.normalizations.length ?? 0).toBeGreaterThan(0);
      expect(auditLayoutCollisions(layout)).toMatchObject({ totalIssues: 0 });

      const svg = exportStandaloneSvg(layout);
      assertPureSvg(svg, layout.width, layout.height);
      // Slop tag clouds and corner badges must never leak into the rendered paper figure
      expect(svg).not.toContain('>fast<');
      expect(svg).not.toContain('>cloud<');
      expect(svg).not.toContain('>sota<');
    }
  );

  it('supports CLI "paperfig systems" and "paperfig check --system --json"', () => {
    const cli = path.resolve('dist-cli/index.js');
    if (!fs.existsSync(cli)) return;
    const listOut = execFileSync(process.execPath, [cli, 'systems'], { encoding: 'utf-8' });
    expect(listOut).toContain('ml-block');
    expect(listOut).toContain('systems-blueprint');
    expect(listOut).toContain('nature-editorial');

    const checkOut = execFileSync(
      process.execPath,
      [cli, 'check', 'examples/system-nature-editorial.yaml', '--json'],
      { encoding: 'utf-8' }
    );
    const report = JSON.parse(checkOut);
    expect(report.ok).toBe(true);
    expect(report.system).toBe('nature-editorial');
    expect(report.collisions.totalIssues).toBe(0);
  });

  it.each([
    ['examples/system-ml-block-advanced.yaml', 'ml-block', 'neurips-text'],
    ['examples/system-systems-blueprint-advanced.yaml', 'systems-blueprint', 'double-col'],
    ['examples/system-nature-editorial-advanced.yaml', 'nature-editorial', 'nature-double'],
  ] as const)(
    'advanced idiom flagship %s passes zero-collision, pure-SVG, determinism, and PDF export',
    async (file, expectedSys, expectedWidthMode) => {
      const yaml = fs.readFileSync(path.resolve(file), 'utf-8');
      const { spec, warnings } = parseOk(yaml);
      expect(warnings).toEqual([]);
      expect(spec.system).toBe(expectedSys);

      const layout = await layoutDiagram(spec);
      expect(layout.system).toBe(expectedSys);
      expect(auditLayoutCollisions(layout)).toMatchObject({ totalIssues: 0 });
      expect(layout.styleAudit?.violations ?? []).toEqual([]);

      const svg = exportStandaloneSvg(layout);
      assertPureSvg(svg, layout.width, layout.height);

      // Determinism
      const again = await layoutDiagram(spec);
      expect(exportStandaloneSvg(again)).toBe(svg);

      // System-specific advanced idiom signatures
      if (expectedSys === 'ml-block') {
        expect(svg).toContain('stroke-dasharray="4 3"'); // zoom-out callout cone rays
        expect(svg).toContain('stroke-width="5.5"'); // automatic wire-crossing white halo bridge
        expect(svg).toContain('Joint Attention'); // dual-stream spanning block
        expect(svg).toContain('4 × 64 × 64'); // 3D tensor-cube sublabel
      } else if (expectedSys === 'systems-blueprint') {
        expect(svg).toContain('stroke-dasharray="8 3 2 3"'); // cross-node dash-dot pool frame
        expect(svg).toContain('Steady State'); // timeline epoch marker
        expect(svg).toContain('GPU Utilization (%)'); // secondary right Y-axis
        expect(svg).toContain('Zoom: 40'); // in-plot zoomed inset box
      } else if (expectedSys === 'nature-editorial') {
        expect(svg).toContain('Recycling'); // bottom recycling return pill
        expect(svg).toContain('Pearson r'); // heatmap colorbar label
        expect(svg).toContain('Aurora (Ours)'); // direct end-of-curve label
        expect(svg).toContain('***'); // significance stars
      }

      // True vector PDF export
      const { buffer, page } = await exportVectorPdf(layout);
      expect(buffer.subarray(0, 5).toString('ascii')).toBe('%PDF-');
      expect(page.mode).toBe(expectedWidthMode);
    }
  );

  it('enforces zero cross-imports between the 4 isolated design systems', () => {
    const dirs = ['ml-block', 'systems-blueprint', 'nature-editorial', 'clean-flow'] as const;
    for (const dir of dirs) {
      const fullDir = path.resolve('src/systems', dir);
      for (const file of fs.readdirSync(fullDir).filter((f) => f.endsWith('.ts'))) {
        const src = fs.readFileSync(path.join(fullDir, file), 'utf-8');
        for (const other of dirs) {
          if (other !== dir) {
            expect(src, `${dir}/${file} must not import from ${other}`).not.toContain(`/${other}`);
          }
        }
        expect(src, `${dir}/${file} must not import legacy themes`).not.toContain('../../core/themes');
        expect(src, `${dir}/${file} must not import legacy layout`).not.toContain('../../core/layout');
        expect(src, `${dir}/${file} must not import legacy renderer`).not.toContain('../../core/renderer');
        expect(src, `${dir}/${file} must not import legacy plot`).not.toContain('../../core/plot');
      }
    }
  });

  it('handles clean-flow edge cases cleanly (empty group edges, invalid color names, signed bars + brackets)', async () => {
    const { spec: emptyGroupSpec } = parseOk(`
system: clean-flow
groups:
  - { id: empty_stage, label: Empty Stage, badge: "01" }
  - { id: main_stage, label: Main Stage, badge: "02" }
nodes:
  - { id: a, label: API, color: "NaN", group: main_stage }
  - { id: b, label: DB, color: "undefined", kind: drum, group: main_stage }
edges:
  - { from: empty_stage, to: a }
  - { from: a, to: b }
`);
    const gLayout = await layoutDiagram(emptyGroupSpec);
    expect(auditLayoutCollisions(gLayout)).toMatchObject({ totalIssues: 0 });
    const gSvg = exportStandaloneSvg(gLayout);
    assertPureSvg(gSvg, gLayout.width, gLayout.height);

    const { spec: negPlotSpec } = parseOk(`
system: clean-flow
plot:
  kind: bar
  height: 110
  bars:
    - { label: A, value: -12 }
    - { label: B, value: 0 }
    - { label: C, value: 24, highlight: true }
  significance:
    - { from: A, to: C, label: "***" }
`);
    const pLayout = await layoutDiagram(negPlotSpec);
    expect(auditLayoutCollisions(pLayout)).toMatchObject({ totalIssues: 0 });
    assertPureSvg(exportStandaloneSvg(pLayout), pLayout.width, pLayout.height);
  });
});
