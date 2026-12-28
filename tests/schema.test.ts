import { describe, expect, it } from 'vitest';
import {
  addEdgeToYaml,
  deleteEdgeFromYaml,
  parseDiagramYaml,
  updateEdgePropsInYaml,
} from '../src/core/parser';
import { parseOk } from './helpers';

const NODE = 'nodes: [{ id: a, label: A }]';
const errorOf = (yaml: string) => {
  const r = parseDiagramYaml(yaml);
  return r.ok ? null : r.error;
};

describe('schema boundaries', () => {
  it.each([
    ['empty document', ''],
    ['scalar document', 'hello'],
    ['list document', '- a\n- b'],
    ['no nodes key', 'title: T'],
    ['empty node list', 'nodes: []'],
    ['empty node id', 'nodes: [{ id: "", label: A }]'],
    ['missing label', 'nodes: [{ id: a }]'],
    ['non-string label', 'nodes: [{ id: a, label: 3 }]'],
    ['unknown theme', `theme: solarized\n${NODE}`],
    ['unknown shape', 'nodes: [{ id: a, label: A, shape: hexagon }]'],
    ['zero width', 'nodes: [{ id: a, label: A, width: 0 }]'],
    ['three-element pos', 'nodes: [{ id: a, label: A, pos: [1, 2, 3] }]'],
    ['edge without target', `${NODE}\nedges: [{ from: a }]`],
  ])('rejects %s', (_name, yaml) => {
    expect(errorOf(yaml)).toBeTruthy();
  });

  it.each([
    ['padding', 8, 120],
    ['spacing.node', 10, 200],
    ['spacing.layer', 16, 260],
    ['spacing.group', 12, 100],
  ])('enforces inclusive range for %s', (key, min, max) => {
    const [top, sub] = key.split('.');
    const doc = (v: number) => `${top}: ${sub ? `{ ${sub}: ${v} }` : v}\n${NODE}`;
    expect(errorOf(doc(min))).toBeNull();
    expect(errorOf(doc(max))).toBeNull();
    expect(errorOf(doc(min - 1))).toContain(key);
    expect(errorOf(doc(max + 1))).toContain(key);
  });

  it('fills in defaults', () => {
    const { spec } = parseOk(`${NODE}\nedges: [{ from: a, to: a }]`);
    expect(spec).toMatchObject({ theme: 'neurips', direction: 'LR', padding: 32, groups: [] });
    expect(spec.nodes[0]).toMatchObject({ shape: 'rounded', role: 'neutral' });
    expect(spec.edges[0]).toMatchObject({ style: 'solid', curve: 'orthogonal', arrow: 'end' });
  });

  it('accepts CSS colors and rejects anything that could escape an SVG attribute', () => {
    const doc = (c: string) => `nodes: [{ id: a, label: A, color: '${c}' }]`;
    for (const ok of ['#abc', '#2563EB', '#2563eb80', 'teal', 'rgb(1, 2, 3)', 'hsl(210 50% 40%)']) {
      expect(errorOf(doc(ok)), ok).toBeNull();
    }
    for (const bad of ['#12345', 'url(https://x.test/a.svg#p)', '"/><script>', 'red;fill:blue', '']) {
      expect(errorOf(doc(bad)), bad).toContain('nodes.0.color');
    }
  });

  it('turns an unquoted "key: value" detail back into text', () => {
    const { spec } = parseOk('nodes:\n  - id: a\n    label: A\n    details:\n      - macOS: ScreenCaptureKit');
    expect(spec.nodes[0].details).toEqual(['macOS: ScreenCaptureKit']);
  });

  it('reports the line of a syntax error', () => {
    const r = parseDiagramYaml('title: ok\nnodes:\n  - id: "unterminated');
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.line).toBeGreaterThanOrEqual(3);
  });
});

describe('integrity warnings', () => {
  it.each([
    ['duplicate node id', 'nodes: [{ id: a, label: A }, { id: a, label: B }]', /Duplicate node id "a"/],
    ['duplicate group id', `groups: [{ id: g, label: G }, { id: g, label: H }]\n${NODE}`, /Duplicate group id/],
    ['id shared by node and group', `groups: [{ id: a, label: G }]\n${NODE}`, /both a node and a group/],
    ['unknown parent', `groups: [{ id: g, label: G, parent: zz }]\n${NODE}`, /unknown parent "zz"/],
    ['self parent', `groups: [{ id: g, label: G, parent: g }]\n${NODE}`, /parent cycle/],
    ['unknown icon', 'nodes: [{ id: a, label: A, icon: constructor }]', /unknown icon/],
  ])('warns about %s', (_name, yaml, pattern) => {
    expect(parseOk(yaml).warnings.join('\n')).toMatch(pattern);
  });
});

describe('edge AST edits', () => {
  it('adds, patches, and deletes edges, ignoring out-of-range indices', () => {
    const src = '# keep me\nnodes: [{ id: a, label: A }, { id: b, label: B }]\n';
    const added = addEdgeToYaml(src, { from: 'a', to: 'b' });
    const patched = updateEdgePropsInYaml(added, 0, { label: 'x' });
    expect(parseOk(patched).spec.edges[0].label).toBe('x');
    expect(patched).toContain('# keep me');
    expect(updateEdgePropsInYaml(patched, 9, { label: 'y' })).toBe(patched);
    expect(parseOk(deleteEdgeFromYaml(patched, 0)).spec.edges).toEqual([]);
  });
});
