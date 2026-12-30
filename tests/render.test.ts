import fs from 'node:fs';
import path from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { auditLayoutCollisions, layoutDiagram } from '../src/core/layout';
import { measureRichLine, parseRichSegments, renderLatexToPureSvg, renderRichLineSvg } from '../src/core/math';
import { renderDiagramToSvg } from '../src/core/renderer';
import { CardStyleSchema, DiagramLayout, NodeShapeSchema, SemanticRoleSchema } from '../src/core/schema';
import { THEME_LIST } from '../src/core/themes';
import { exportGithubReadmeBundle, exportStandaloneSvg } from '../src/export/svg';
import { assertPureSvg, assertWellFormedXml, parseOk } from './helpers';

const layoutOf = (yaml: string) => layoutDiagram(parseOk(yaml).spec);

/** One diagram that touches every shape, role, edge style, and text feature. */
const KITCHEN_SINK = `
title: 'Every feature & <tag> "quoted" $\\mathcal{L}$'
subtitle: 한글 부제목 · 日本語
groups:
  - { id: outer, label: 'Outer $\\alpha$', badge: ×N, role: attention }
  - { id: inner, label: Inner, parent: outer, style: solid, role: memory }
nodes:
${NodeShapeSchema.options
  .map(
    (shape, i) => `  - id: n${i}
    label: 'Shape ${shape} $x_{${i}}$'
    sublabel: "[B, T, ${i}]"
    shape: ${shape}
    role: ${SemanticRoleSchema.options[i]}
    badge: B${i}
    ${i < 3 ? 'group: inner' : i < 5 ? 'group: outer' : 'icon: cpu'}
    ${i % 2 ? "details: ['$\\frac{a}{b}$ & more', plain]\n    tags: [t<1, 'a&b']" : 'dashed: true'}`
  )
  .join('\n')}
edges:
${NodeShapeSchema.options
  .slice(1)
  .map(
    (_, i) =>
      `  - { from: n${i}, to: n${i + 1}, label: '$e_{${i}}$', role: ${SemanticRoleSchema.options[i]}, arrow: ${
        ['end', 'both', 'none'][i % 3]
      }, style: ${['solid', 'dashed', 'dotted'][i % 3]} }`
  )
  .join('\n')}
  - { from: n0, to: n5, curve: curved, arc: 60 }
  - { from: n4, to: n4, label: loop }
`;

describe('SVG output contract', () => {
  let sink: DiagramLayout;
  beforeAll(async () => {
    sink = await layoutOf(KITCHEN_SINK);
  });

  it.each(THEME_LIST.map((t) => t.id))('theme %s renders pure, well-formed SVG', (themeOverride) => {
    for (const cardStyleOverride of [undefined, ...CardStyleSchema.options]) {
      const svg = exportStandaloneSvg(sink, { themeOverride, cardStyleOverride });
      assertPureSvg(svg, sink.width, sink.height);
      expect(svg).not.toContain('data-pf-');
      expect(svg).not.toContain('$');
      expect(svg).toMatch(/<g fill="#[0-9A-Fa-f]{6}"[^>]*scale\([^)]*\)">.*?<path /);
    }
  });

  it('is deterministic', async () => {
    const again = await layoutOf(KITCHEN_SINK);
    const opts = { themeOverride: 'chalkboard' } as const;
    expect(exportStandaloneSvg(again, opts)).toBe(exportStandaloneSvg(sink, opts));
  });

  it('scopes ids by theme so light and dark can share a page', () => {
    const { lightSvg, darkSvg } = exportGithubReadmeBundle(sink, { basePath: '.' });
    const ids = (svg: string) => [...svg.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]);
    expect(ids(lightSvg).length).toBeGreaterThan(0);
    expect(ids(lightSvg).filter((id) => ids(darkSvg).includes(id))).toEqual([]);
  });

  it('omits the background when transparent', () => {
    const bg = `<rect x="0" y="0" width="${sink.width}" height="${sink.height}"`;
    expect(exportStandaloneSvg(sink)).toContain(bg);
    expect(exportStandaloneSvg(sink, { transparent: true })).not.toContain(bg);
  });

  it('escapes colors even when a spec bypasses schema validation', async () => {
    const { spec } = parseOk('nodes: [{ id: a, label: A }]');
    spec.nodes[0].color = '"/><script>alert(1)</script>';
    const layout = await layoutDiagram(spec);
    assertPureSvg(renderDiagramToSvg(layout, { cleanForExport: true }), layout.width, layout.height);
  });

  it('escapes the README alt text and writes clean relative paths', async () => {
    const layout = await layoutOf(`title: 'A "B" <C>'\nnodes: [{ id: a, label: A }]`);
    const md = exportGithubReadmeBundle(layout, { basePath: '.', name: 'x' }).markdownSnippet;
    expect(md).toContain('alt="A &quot;B&quot; &lt;C&gt;"');
    expect(md).toContain('src="./x-light.svg"');
  });
});

describe('LaTeX math', () => {
  it('keeps nested <svg> from stretchy delimiters balanced', () => {
    for (const tex of [
      '\\underbrace{abcdefghijklmnopqrstuvw}_{x}',
      '\\left(\\begin{matrix}1\\\\2\\\\3\\\\4\\\\5\\end{matrix}\\right)',
    ]) {
      const { innerMarkup } = renderLatexToPureSvg(tex, 13);
      expect(innerMarkup).toContain('<svg');
      assertWellFormedXml(`<g>${innerMarkup}</g>`);
    }
  });

  it('draws formulas at their measured size', () => {
    for (const fontSize of [10.5, 13]) {
      const svg = renderRichLineSvg('$E = mc^2$', 0, 0, { fontSize, fontFamily: 'serif', fill: '#000000' });
      expect(Number(svg.match(/scale\(([\d.]+)\)/)![1])).toBeCloseTo((fontSize * 1.04) / 1000, 5);
    }
  });

  it('shows the source of malformed TeX as text', () => {
    const math = renderLatexToPureSvg('\\frac{a', 13);
    expect(math.innerMarkup).toContain('>\\frac{a</text>');
    assertWellFormedXml(`<g>${math.innerMarkup}</g>`);
  });

  it('does not let \\href create links', () => {
    expect(renderLatexToPureSvg('\\href{javascript:alert(1)}{x}', 13).innerMarkup).not.toMatch(/<a\b|href/);
  });

  it('splits text and math, honoring escaped dollars', () => {
    expect(parseRichSegments('Loss $\\mathcal{L}$ ok')).toEqual([
      { type: 'text', content: 'Loss ' },
      { type: 'math', content: '\\mathcal{L}' },
      { type: 'text', content: ' ok' },
    ]);
    expect(parseRichSegments('costs \\$5 or \\$6')).toEqual([{ type: 'text', content: 'costs $5 or $6' }]);
    expect(parseRichSegments('only $5')).toEqual([{ type: 'text', content: 'only $5' }]);
  });

  it('reserves height for tall formulas and width for CJK', () => {
    expect(measureRichLine('$\\frac{\\sum_i x_i}{\\sqrt{N}}$', 13).height).toBeGreaterThan(
      measureRichLine('plain', 13).height
    );
    expect(measureRichLine('かな', 10).width).toBeCloseTo(20);
  });
});

describe('layout regressions', () => {
  it('lays out every example file without warnings or collisions', async () => {
    for (const file of fs.readdirSync('examples').filter((f) => f.endsWith('.yaml'))) {
      const { spec, warnings } = parseOk(fs.readFileSync(path.join('examples', file), 'utf-8'));
      expect(warnings, file).toEqual([]);
      const layout = await layoutDiagram(spec);
      expect(auditLayoutCollisions(layout), file).toMatchObject({ totalIssues: 0 });
      assertPureSvg(exportStandaloneSvg(layout), layout.width, layout.height);
    }
  });

  it('draws the detour of a straight edge instead of cutting through the obstacle', async () => {
    const layout = await layoutOf(`nodes:
  - { id: a, label: A, pos: [0, 0] }
  - { id: m, label: M, pos: [200, 0] }
  - { id: b, label: B, pos: [400, 0] }
edges: [{ from: a, to: b, curve: straight }]`);
    expect(layout.edges[0].points.length).toBeGreaterThan(2);
    expect(auditLayoutCollisions(layout).totalIssues).toBe(0);
    const d = exportStandaloneSvg(layout).match(/<path d="([^"]+)" fill="none"/)![1];
    expect(d).toContain('Q');
  });

  it('never routes an edge back through its own endpoints', async () => {
    const layout = await layoutOf(`nodes:
  - { id: a, label: A, pos: [0, 0] }
  - { id: b, label: B, pos: [400, 0] }
edges: [{ from: b, to: a, fromSide: right, toSide: top }]`);
    expect(auditLayoutCollisions(layout).edgeNodeIntersections).toEqual([]);
  });

  it('routes self loops outside the node', async () => {
    const layout = await layoutOf('nodes: [{ id: a, label: A }]\nedges: [{ from: a, to: a, label: again }]');
    const [edge] = layout.edges;
    const node = layout.nodeMap.get('a')!;
    expect(edge.points[1].y).toBeLessThan(node.y);
    expect(auditLayoutCollisions(layout).totalIssues).toBe(0);
  });

  it('lands edges on the outline of circles, even non-square ones', async () => {
    const layout = await layoutOf(`nodes:
  - { id: a, label: A }
  - { id: c, label: C, shape: circle, width: 120, height: 60 }
edges: [{ from: a, to: c }]`);
    const c = layout.nodeMap.get('c')!;
    const end = layout.edges[0].points.at(-1)!;
    expect(Math.hypot(end.x - (c.x + 60), end.y - (c.y + 30))).toBeCloseTo(30, 0);
  });

  it('widens the canvas for long titles and keeps the content centered', async () => {
    const title = 'A deliberately long title that is far wider than one small node';
    const layout = await layoutOf(`title: ${title}\nnodes: [{ id: a, label: A }]`);
    expect(layout.width).toBeGreaterThan(measureRichLine(title, 16.5, true).width);
    const n = layout.nodes[0];
    expect(Math.abs(n.x + n.width / 2 - layout.width / 2)).toBeLessThanOrEqual(1);
  });

  it('keeps groups with long headers apart and survives parent cycles', async () => {
    const layout = await layoutOf(`groups:
  - { id: g1, label: A Very Long Group Title Around A Tiny Node, badge: Badge }
  - { id: g2, label: Another Very Long Group Title Right Beside It }
  - { id: x, label: X, parent: y }
  - { id: y, label: Y, parent: x }
nodes:
  - { id: a, label: a, group: g1 }
  - { id: b, label: b, group: g2 }
  - { id: c, label: c, group: x }
edges: [{ from: a, to: b }, { from: b, to: c }]`);
    expect(auditLayoutCollisions(layout).totalIssues).toBe(0);
  });

  it('audits overlapping groups', async () => {
    const layout = await layoutOf(`groups: [{ id: g1, label: G1 }, { id: g2, label: G2 }]
nodes:
  - { id: a, label: a, group: g1, pos: [0, 0] }
  - { id: b, label: b, group: g2, pos: [60, 60] }`);
    expect(auditLayoutCollisions(layout).groupOverlaps).toContain('g1<>g2');
  });
});

describe('theme contrast (WCAG)', () => {
  const luminance = (hex: string) => {
    const [r, g, b] = [1, 3, 5]
      .map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
      .map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const contrast = (a: string, b: string) => {
    const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
    return (hi + 0.05) / (lo + 0.05);
  };

  it.each(THEME_LIST.map((t) => [t.id, t] as const))('%s is readable', (_id, t) => {
    const text: Array<[string, string, string]> = [
      ['title', t.titleColor, t.background],
      ['subtitle', t.subtitleColor, t.background],
      ['edge label', t.edgeLabelText, t.edgeLabelBg],
    ];
    const lines: Array<[string, string, string]> = [['edge', t.edgeColor, t.background]];
    for (const [role, p] of Object.entries(t.roles)) {
      text.push(
        [`${role} text`, p.text, p.fill],
        [`${role} subtext`, p.subtext, p.fill],
        [`${role} badge`, p.badgeText, p.badgeBg],
        [`${role} group label`, p.groupLabel, p.groupBg],
        [`${role} edge label`, p.subtext, t.edgeLabelBg]
      );
      lines.push([`${role} stroke`, p.stroke, t.background]);
    }
    const failures = [
      ...text.filter(([, a, b]) => contrast(a, b) < 4.5),
      ...lines.filter(([, a, b]) => contrast(a, b) < 3),
    ];
    expect(failures).toEqual([]);
  });
});

describe('publication graphic grammars (evidence-backed)', () => {
  const sampleDiagram = `groups:
  - { id: g1, label: Stage A, role: input, style: solid }
nodes:
  - { id: a, label: Encoder, role: encoder, group: g1 }
  - { id: b, label: Decoder, role: decoder }
edges:
  - { from: a, to: b, label: z, step: 1 }`;

  const sampleBar = `plot:
  kind: grouped-bar
  categories: ['A', 'B']
  series:
    - { name: Base, values: [40, 55], errors: [3, 2] }
    - { name: Ours, values: [62, 78], errors: [2, 1.5] }`;

  const sampleLine = `plot:
  kind: line
  series:
    - { name: M1, points: [{ x: 1, y: 10 }, { x: 2, y: 20 }] }
    - { name: M2, points: [{ x: 1, y: 14 }, { x: 2, y: 28 }] }`;

  it('distinguishes neurips, cvpr-vivid, nature, ieee, and minimal-mono structurally', async () => {
    const dLayout = await layoutOf(sampleDiagram);
    const bLayout = await layoutOf(sampleBar);
    const lLayout = await layoutOf(sampleLine);

    const neuripsD = exportStandaloneSvg(dLayout, { themeOverride: 'neurips' });
    const cvprD = exportStandaloneSvg(dLayout, { themeOverride: 'cvpr-vivid' });
    const natureD = exportStandaloneSvg(dLayout, { themeOverride: 'nature' });
    const ieeeD = exportStandaloneSvg(dLayout, { themeOverride: 'ieee' });
    const monoD = exportStandaloneSvg(dLayout, { themeOverride: 'minimal-mono' });

    for (const svg of [neuripsD, cvprD, natureD, ieeeD, monoD]) {
      assertPureSvg(svg, dLayout.width, dLayout.height);
    }

    // NeurIPS: DiT/Mamba borderless pastel nodes + neutral soft-zone group + Stealth arrows
    expect(neuripsD).toContain('fill="#D6E6FB" stroke="none"');
    expect(neuripsD).toContain('M 0.6 1.8 L 9.2 5 L 0.6 8.2 L 2.8 5 z');
    // CVPR: matched-hue crisp 1.6px strokes (SAM/VGGT)
    expect(cvprD).toContain('stroke="#4D9955" stroke-width="1.6"');
    // Nature: Helvetica sans + sharp rx=0 0.75px hairlines (AlphaFold 3)
    expect(natureD).toContain('Helvetica');
    expect(natureD).toContain('stroke-width="0.75"');
    // IEEE: sharp 90deg schematic + legend-border frame + outlined step circle (vLLM/IEEE)
    expect(ieeeD).toContain('stroke="#000000" stroke-width="1.05"');
    expect(ieeeD).not.toContain('pf-ieee-hatch-diag');
    // Minimal Mono (MIT Press / MetaDB): open top-rule + uppercase tracked header + open chevron
    expect(monoD).toContain('STAGE A');
    expect(monoD).toContain('letter-spacing="0.9"');
    expect(monoD).toContain('M 2.0 1.8 L 8.2 5 L 2.0 8.2');

    // Plot grammars:
    const ieeeBar = exportStandaloneSvg(bLayout, { themeOverride: 'ieee' });
    const natureBar = exportStandaloneSvg(bLayout, { themeOverride: 'nature' });
    const neuripsBar = exportStandaloneSvg(bLayout, { themeOverride: 'neurips' });
    const ieeeLine = exportStandaloneSvg(lLayout, { themeOverride: 'ieee' });
    assertPureSvg(ieeeBar, bLayout.width, bLayout.height);
    assertPureSvg(natureBar, bLayout.width, bLayout.height);
    assertPureSvg(neuripsBar, bLayout.width, bLayout.height);
    assertPureSvg(ieeeLine, lLayout.width, lLayout.height);

    // IEEE bars use true SVG hatch patterns; IEEE lines use dashed gridlines
    expect(ieeeBar).toContain('pf-ieee-phatch-diag');
    expect(ieeeLine).toContain('stroke-dasharray="2.5 2.5"');
    // Nature bars: opaque sharp solid fill, stroke="none", zero gridlines, NPG blue #0072B2
    expect(natureBar).toContain('fill="#0072B2" fill-opacity="1" stroke="none"');
    // NeurIPS bars: Seaborn Deep palette #4C72B0
    expect(neuripsBar).toContain('#4C72B0');
  });

  it('applies venue-authentic multi-panel defaults (Nature bold a/b frameless, IEEE bottom (a)/(b))', async () => {
    const mk = (theme: string) => `theme: ${theme}
panels:
  - { id: p1, title: Method, nodes: [{ id: a, label: A }] }
  - { id: p2, title: Result, nodes: [{ id: b, label: B }] }`;

    const natLayout = await layoutOf(mk('nature'));
    expect(natLayout.panels!.frame).toBe('none');
    expect(natLayout.panels!.labelStyle).toBe('lower-bold');
    expect(natLayout.panels!.panels[0].badge).toBe('a');
    expect(natLayout.panels!.panels[1].badge).toBe('b');

    const ieeeLayout = await layoutOf(mk('ieee'));
    expect(ieeeLayout.panels!.frame).toBe('none');
    expect(ieeeLayout.panels!.labelPosition).toBe('bottom');
    expect(ieeeLayout.panels!.panels[0].badge).toBe('(a)');
    expect(ieeeLayout.panels!.panels[0].contentY).toBeLessThan(ieeeLayout.panels!.panels[0].y + 20);
    assertPureSvg(exportStandaloneSvg(ieeeLayout), ieeeLayout.width, ieeeLayout.height);
  });
});
