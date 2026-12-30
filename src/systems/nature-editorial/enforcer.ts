import type { DiagramSpec, EdgeSpec, GroupSpec, NodeSpec, PlotSpec } from '../../core/schema';
import type { StyleAuditReport } from '../types';

/** Generic architecture nouns that are safe to lower-case when they appear mid-label. */
const GENERIC_WORDS = new Set([
  'Module', 'Modules', 'Layer', 'Layers', 'Network', 'Encoder', 'Decoder', 'Embedder', 'Embedding', 'Head',
  'Block', 'Blocks', 'Search', 'Generation', 'Representation', 'Attention', 'Update', 'Model', 'Features',
  'Input', 'Output', 'Iterations', 'Prediction', 'Loss', 'Data', 'Stage', 'Pipeline', 'Backbone',
]);
const EMOJI = /[\p{Extended_Pictographic}\uFE0F]/gu;
const HYPE = /\b(revolutionary|state[- ]of[- ]the[- ]art|cutting[- ]edge|next[- ]gen\w*|powerful|seamless|blazing|ultimate|novel)\b/i;

class Audit {
  private counts = new Map<string, number>();
  readonly violations: string[] = [];
  readonly suggestions: string[] = [];
  note(msg: string) {
    this.counts.set(msg, (this.counts.get(msg) ?? 0) + 1);
  }
  report(): StyleAuditReport {
    return {
      system: 'nature-editorial',
      normalizations: [...this.counts].map(([m, n]) => (n > 1 ? `${m} (×${n})` : m)),
      violations: this.violations,
      suggestions: this.suggestions,
    };
  }
}

function clean(text: string, audit: Audit): string {
  let out = text.replace(EMOJI, '');
  if (out !== text) audit.note('Removed emoji from labels');
  const spaced = out.split('\n').map((l) => l.replace(/[ \t]+/g, ' ').trim()).join('\n').trim();
  if (spaced !== out) audit.note('Normalized label whitespace');
  out = spaced;
  if (/[^.]\.$/.test(out) && !/\b(repr|etc|vs|al)\.$/.test(out)) {
    out = out.slice(0, -1);
    audit.note('Removed trailing period');
  }
  if (!out.includes('$')) {
    const cased = out.replace(/(?<=[a-z\d)] )([A-Z][a-z]+)\b/g, (w) => (GENERIC_WORDS.has(w) ? w.toLowerCase() : w));
    if (cased !== out) audit.note('Converted Title Case to sentence case');
    out = cased;
  }
  if (HYPE.test(out)) audit.suggestions.push(`Marketing wording in "${out}"; Nature figures use neutral descriptions.`);
  return out;
}

function normalizeNode(node: NodeSpec, audit: Audit): NodeSpec {
  const n: NodeSpec = { ...node, label: clean(node.label, audit) };
  if (n.sublabel) n.sublabel = clean(n.sublabel, audit);
  if (n.details) n.details = n.details.map((d) => clean(d, audit));
  if (n.icon) { delete n.icon; audit.note('Removed node icon'); }
  if (n.tags) { delete n.tags; audit.note('Removed tag pills'); }
  if (n.badge) {
    // Block counts are scientific content, so they survive as plain text.
    if (/^[×x]\s*\d+$|\d+\s*blocks?/i.test(n.badge)) n.sublabel = n.sublabel ? `${n.sublabel}\n${n.badge}` : n.badge;
    delete n.badge;
    audit.note('Removed corner badge pill');
  }
  if (n.cascade) { delete n.cascade; audit.note('Removed decorative cascade'); }
  if (n.kind === 'op' || n.shape === 'circle') n.shape = 'circle';
  else if (n.kind === 'drum' || n.glyph === 'drum' || n.shape === 'cylinder') n.shape = 'cylinder';
  else if (n.shape !== 'box') {
    if (n.shape !== 'rounded') audit.note(`Replaced "${n.shape}" shape with sharp hairline module`);
    n.shape = 'box';
  }
  return n;
}

function normalizePlot(plot: PlotSpec, audit: Audit): PlotSpec {
  const p = { ...plot };
  if (p.grid) audit.note('Disabled plot gridlines');
  p.grid = false;
  if (p.kind === 'bar' && p.showValues && !p.bars.some((b) => b.valueLabel)) {
    p.showValues = false;
    audit.note('Omitted printed bar values');
  }
  if (p.directLabels && p.kind === 'line') {
    if (p.legend !== 'none') { p.legend = 'none'; audit.note('Replaced legend with direct curve labels'); }
  } else if (p.directLabels && (p.kind === 'grouped-bar' || p.kind === 'scatter') && p.series.length > 1 && p.legend === 'none') {
    p.legend = 'top';
    audit.note('Kept legend: direct labels need line endpoints');
  }
  if (p.yScale === 'log') {
    const dots = p.kind === 'bar' ? p.bars.flatMap((b) => b.points ?? [])
      : p.kind === 'grouped-bar' ? p.series.flatMap((s) => (s.points ?? []).flat()) : [];
    if (dots.some((v) => v <= 0)) audit.violations.push('Replicate points must be positive on a log scale.');
  }
  if (p.kind === 'timeline') {
    audit.suggestions.push('Timelines render in a minimal style here; use the systems-blueprint system for dense schedules.');
  }
  if (p.kind !== 'bar' && p.kind !== 'grouped-bar') {
    if (p.significance?.length) audit.violations.push('Significance brackets are only supported on bar and grouped-bar plots.');
  } else {
    const names = p.kind === 'bar' ? p.bars.map((b) => b.label) : p.categories;
    const series = p.kind === 'grouped-bar' ? p.series.map((s) => s.name) : [];
    const known = (ref: string) =>
      names.includes(ref) || series.includes(ref) || series.some((s) => names.some((c) => ref === `${s}@${c}`));
    for (const s of p.significance ?? []) {
      for (const ref of [s.from, s.to]) {
        if (!known(ref)) audit.violations.push(`Significance reference "${ref}" matches no bar, category or series.`);
      }
      if (names.length > 1 && series.includes(s.from) && series.includes(s.to)) {
        audit.suggestions.push(
          `Bracket ${s.from}–${s.to} is drawn on the first category only; use "series@category" to target another.`
        );
      }
    }
  }
  return p;
}

export function enforceNatureStyle(input: DiagramSpec): { spec: DiagramSpec; audit: StyleAuditReport } {
  const audit = new Audit();
  const groups = (list: GroupSpec[]) =>
    list.map((g) => {
      const out: GroupSpec = { ...g, label: clean(g.label, audit) };
      if (out.badge) { delete out.badge; audit.note('Removed group badge pill'); }
      if (out.cascade) delete out.cascade;
      return out;
    });
  const edges = (list: EdgeSpec[], ids: Set<string>) =>
    list.map((e) => {
      for (const ref of [e.from, e.to]) if (!ids.has(ref)) audit.violations.push(`Edge references unknown id "${ref}".`);
      const out: EdgeSpec = { ...e };
      if (out.label) out.label = clean(out.label, audit);
      if (out.curve !== 'orthogonal') { out.curve = 'orthogonal'; audit.note('Routed edge orthogonally'); }
      return out;
    });
  const graph = (nodes: NodeSpec[], grp: GroupSpec[], es: EdgeSpec[]) => {
    const ids = new Set([...nodes.map((n) => n.id), ...grp.map((g) => g.id)]);
    if (nodes.length > 18) audit.suggestions.push('More than 18 modules in one panel; consider splitting into panels.');
    return { nodes: nodes.map((n) => normalizeNode(n, audit)), groups: groups(grp), edges: edges(es, ids) };
  };

  const spec: DiagramSpec = { ...input, theme: 'nature', system: 'nature-editorial' };
  if (spec.subtitle) { delete spec.subtitle; audit.note('Removed subtitle banner'); }
  if (spec.cardStyle) { delete spec.cardStyle; audit.note('Removed card style'); }
  if (spec.title) spec.title = clean(spec.title, audit);
  if (spec.panels?.length) {
    const inherited = new Set((spec.tracks ?? []).map((t) => t.id));
    spec.panels = spec.panels.map((panel) => {
      const p = { ...panel, ...graph(panel.nodes, panel.groups, panel.edges) };
      if (p.subtitle) { delete p.subtitle; audit.note('Removed panel subtitle'); }
      if (p.cardStyle) { delete p.cardStyle; audit.note('Removed card style'); }
      if (p.title) p.title = clean(p.title, audit);
      if (p.plot) p.plot = normalizePlot(p.plot, audit);
      const tracks = new Set([...inherited, ...(p.tracks ?? []).map((t) => t.id)]);
      for (const e of p.edges) if (e.track && !tracks.has(e.track)) audit.violations.push(`Unknown track "${e.track}".`);
      return p;
    });
    if (spec.panelLayout && spec.panelLayout.frame && spec.panelLayout.frame !== 'none') {
      spec.panelLayout = { ...spec.panelLayout, frame: 'none' };
      audit.note('Removed panel frames');
    }
  } else {
    Object.assign(spec, graph(spec.nodes, spec.groups, spec.edges));
    if (spec.plot) spec.plot = normalizePlot(spec.plot, audit);
    const tracks = new Set((spec.tracks ?? []).map((t) => t.id));
    for (const e of spec.edges) if (e.track && !tracks.has(e.track)) audit.violations.push(`Unknown track "${e.track}".`);
    for (const t of spec.tracks ?? []) {
      if (!spec.edges.some((e) => e.track === t.id)) audit.suggestions.push(`Track "${t.label}" has no edges and is not drawn.`);
    }
    if (spec.nodes.length > 3 && !spec.nodes.some((n) => n.weight)) {
      audit.suggestions.push('Set node `weight` (e.g. block count) to size modules by compute.');
    }
  }
  return { spec, audit: audit.report() };
}
