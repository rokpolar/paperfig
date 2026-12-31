import type { DiagramSpec, EdgeSpec, GroupSpec, NodeSpec, PlotSpec } from '../../core/schema';
import { hasMathSyntax } from '../../core/math';
import type { StyleAuditReport } from '../types';

const EMOJI = /[\p{Extended_Pictographic}\uFE0F]/gu;
const HYPE =
  /\b(?:revolutionary|next[- ]gen(?:eration)?|blazing(?:ly)?(?:[- ]fast)?|game[- ]changing|groundbreaking|unprecedented|cutting[- ]edge|seamless(?:ly)?|supercharged|magical|state[- ]of[- ]the[- ]art|world[- ]class|best[- ]in[- ]class)\b[ \t]*/gi;
const DETAIL_CHARS = 34;
const MAX_DETAILS = 2;
const PLAIN_KINDS = new Set(['default', 'op', 'drum', 'strata', 'table', 'ellipsis']);

class Audit {
  private counts = new Map<string, number>();
  readonly violations: string[] = [];
  readonly suggestions: string[] = [];
  note(msg: string) {
    this.counts.set(msg, (this.counts.get(msg) ?? 0) + 1);
  }
  report(): StyleAuditReport {
    return {
      system: 'clean-flow',
      normalizations: [...this.counts].map(([m, n]) => (n > 1 ? `${m} (×${n})` : m)),
      violations: this.violations,
      suggestions: this.suggestions,
    };
  }
}

function clean(text: string, audit: Audit): string {
  let out = text.replace(EMOJI, '');
  if (out !== text) audit.note('Removed emoji');
  if (!hasMathSyntax(out)) {
    const calm = out.replace(HYPE, '');
    if (calm !== out && calm.trim()) {
      audit.note('Removed promotional wording');
      out = calm.trim().replace(/^[a-z]/, (c) => c.toUpperCase());
    }
  }
  return out.split('\n').map((l) => l.replace(/[ \t]+/g, ' ').trim()).join('\n').trim();
}

function shorten(text: string, audit: Audit): string {
  const flat = text.replace(/\s*\n\s*/g, ' ');
  const chars = Array.from(flat);
  if (hasMathSyntax(flat) || chars.length <= DETAIL_CHARS) return flat;
  audit.note('Shortened long detail line');
  const cut = chars.slice(0, DETAIL_CHARS - 1).join('');
  const space = cut.lastIndexOf(' ');
  return `${(space > 14 ? cut.slice(0, space) : cut).replace(/[\s,;:.–-]+$/, '')}…`;
}

function normalizeNode(node: NodeSpec, audit: Audit): NodeSpec {
  const n: NodeSpec = { ...node, label: clean(node.label, audit) };
  if (n.sublabel) n.sublabel = clean(n.sublabel, audit);
  if (n.icon) { delete n.icon; audit.note('Removed node icon'); }
  if (n.tags) { delete n.tags; audit.note('Removed tag cloud'); }
  if (n.badge) {
    // A repeat count is information; "New" or "Beta" is decoration.
    if (/^[×x]\s*\d+$/i.test(n.badge)) n.sublabel = n.sublabel ? `${n.sublabel} · ${n.badge}` : n.badge;
    delete n.badge;
    audit.note('Removed node badge pill');
  }
  if (n.cascade) { delete n.cascade; audit.note('Removed decorative cascade'); }
  if (n.pos) { delete n.pos; audit.note('Replaced manual position with stage alignment'); }
  if (n.details?.length) {
    if (n.details.length > MAX_DETAILS) audit.note(`Kept the first ${MAX_DETAILS} detail lines`);
    n.details = n.details.slice(0, MAX_DETAILS).map((d) => shorten(clean(d, audit), audit)).filter(Boolean);
  }
  if (n.kind === 'table' && !n.table) delete n.kind;
  if (n.kind === 'strata' && !n.strata?.length) delete n.kind;
  if (!n.kind && n.table) n.kind = 'table';
  if (!n.kind && n.strata?.length) n.kind = 'strata';
  if (n.tokens?.length && !n.sublabel) {
    const words = n.tokens
      .filter((t) => t && !/^#[0-9a-f]{3,8}$/i.test(t))
      .map((t) => clean(t, audit))
      .filter(Boolean);
    if (words.length) n.sublabel = shorten(words.join(' · '), audit);
  }
  if (n.kind && !PLAIN_KINDS.has(n.kind)) {
    audit.note(`Drew "${n.kind}" as a clean card`);
    delete n.kind;
  }
  if (n.kind === 'op') n.shape = 'circle';
  else if (n.kind === 'drum' || n.glyph === 'drum') n.shape = 'cylinder';
  else if (n.kind === 'table' || n.kind === 'strata' || n.kind === 'ellipsis') n.shape = 'rounded';
  else if (n.shape !== 'circle' && n.shape !== 'cylinder' && n.shape !== 'rounded') {
    audit.note(`Replaced "${n.shape}" shape with a rounded card`);
    n.shape = 'rounded';
  }
  return n;
}

/** "Step 1", "stage 02" and "1" become "01"; single letters survive; everything else is decoration. */
function stageBadge(raw: string): string | undefined {
  const num = raw.trim().match(/^(?:step|stage|phase|tier|layer)?\s*#?(\d{1,2})$/i);
  if (num) return num[1].padStart(2, '0');
  return /^[A-Z]$/i.test(raw.trim()) ? raw.trim().toUpperCase() : undefined;
}

function normalizeGroup(group: GroupSpec, audit: Audit): GroupSpec {
  const g: GroupSpec = { ...group, label: clean(group.label, audit) };
  if (g.badge) {
    const badge = stageBadge(g.badge);
    if (badge) g.badge = badge;
    else { delete g.badge; audit.note('Removed non-numeric stage badge'); }
  }
  if (g.cascade) { delete g.cascade; audit.note('Removed decorative cascade'); }
  return g;
}

function normalizePlot(plot: PlotSpec, audit: Audit): PlotSpec {
  const p = { ...plot };
  if (p.inset) {
    delete p.inset;
    audit.note('Removed plot inset');
    audit.suggestions.push('clean-flow does not draw insets; use a second panel with a zoomed domain.');
  }
  if (p.significance?.length && p.kind !== 'bar' && p.kind !== 'grouped-bar') {
    audit.violations.push('Significance brackets are only supported on bar and grouped-bar plots.');
  }
  if (p.kind === 'bar' || p.kind === 'grouped-bar') {
    const names = p.kind === 'bar'
      ? p.bars.map((b) => b.label)
      : [...p.categories, ...p.series.flatMap((s) => [s.name, ...p.categories.map((c) => `${s.name}@${c}`)])];
    for (const s of p.significance ?? []) {
      for (const ref of [s.from, s.to]) {
        if (!names.includes(ref)) audit.violations.push(`Significance reference "${ref}" matches no bar, category or series.`);
      }
    }
    if (p.significance?.length && p.orientation === 'horizontal') {
      audit.suggestions.push('Significance brackets are drawn on vertical bars only.');
    }
  }
  return p;
}

export function normalizeCleanFlow(input: DiagramSpec): { spec: DiagramSpec; audit: StyleAuditReport } {
  const audit = new Audit();
  const graph = (nodes: NodeSpec[], groups: GroupSpec[], edges: EdgeSpec[]) => {
    const ids = new Set([...nodes.map((n) => n.id), ...groups.map((g) => g.id)]);
    const cards = nodes.filter((n) => !n.dimmed).length;
    if (cards > 14) audit.suggestions.push(`${cards} nodes is a lot for a 5-second read; consider splitting the diagram.`);
    return {
      nodes: nodes.map((n) => normalizeNode(n, audit)),
      groups: groups.map((g) => normalizeGroup(g, audit)),
      edges: edges.map((e) => {
        for (const ref of [e.from, e.to]) if (!ids.has(ref)) audit.violations.push(`Edge references unknown id "${ref}".`);
        const out: EdgeSpec = { ...e };
        if (out.label) {
          out.label = clean(out.label, audit).replace(/\s*\n\s*/g, ' ');
          if (out.label.length > 24) audit.suggestions.push(`Edge label "${out.label}" is long; aim for 1-3 words.`);
        }
        if (out.curve !== 'orthogonal') { out.curve = 'orthogonal'; audit.note('Routed edge orthogonally'); }
        if (out.arc !== undefined) delete out.arc;
        return out;
      }),
    };
  };
  const dropCardStyle = (o: { cardStyle?: DiagramSpec['cardStyle'] }) => {
    if (!o.cardStyle) return;
    audit.note(`Removed "${o.cardStyle}" card style`);
    delete o.cardStyle;
  };

  const spec: DiagramSpec = { ...input, system: 'clean-flow' };
  dropCardStyle(spec);
  if (spec.title) spec.title = clean(spec.title, audit);
  if (spec.subtitle) spec.subtitle = clean(spec.subtitle, audit);
  if (spec.panels?.length) {
    spec.panels = spec.panels.map((panel) => {
      const p = { ...panel, ...graph(panel.nodes, panel.groups, panel.edges) };
      dropCardStyle(p);
      if (p.title) p.title = clean(p.title, audit);
      if (p.subtitle) p.subtitle = clean(p.subtitle, audit);
      if (p.plot) p.plot = normalizePlot(p.plot, audit);
      return p;
    });
  } else {
    Object.assign(spec, graph(spec.nodes, spec.groups, spec.edges));
    if (spec.plot) spec.plot = normalizePlot(spec.plot, audit);
  }
  return { spec, audit: audit.report() };
}
