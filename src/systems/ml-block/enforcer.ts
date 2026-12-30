import type { DiagramSpec, NodeSpec } from '../../core/schema';
import type { StyleAuditReport } from '../types';

const OP_LABEL = /^(\$?\\?(oplus|otimes|times|sigma|odot)\$?|[+×⊕⊗⊙σ*∗·−-])$/;

/** Deterministic, idempotent normalizer: the same content renders the same way whoever wrote the spec. */
export function normalizeSpec(input: DiagramSpec): { spec: DiagramSpec; audit: StyleAuditReport } {
  const audit: StyleAuditReport = { system: 'ml-block', normalizations: [], violations: [], suggestions: [] };
  const note = (m: string) => audit.normalizations.push(m);
  const spec: DiagramSpec = structuredClone(input);

  if (spec.subtitle) {
    note('Removed figure subtitle (put it in the LaTeX caption).');
    delete spec.subtitle;
  }
  if (spec.title) audit.suggestions.push('Paper figures usually omit an in-figure title; prefer the LaTeX \\caption.');
  if (spec.cardStyle) {
    note(`Removed cardStyle "${spec.cardStyle}" (ml-block uses flat borderless pills).`);
    delete spec.cardStyle;
  }
  if (spec.direction !== 'TB' && spec.direction !== 'BT') {
    if (spec.nodes.length) note(`Direction ${spec.direction} mapped to BT (ml-block stacks layers vertically).`);
    spec.direction = 'BT';
  }
  if (spec.wireLegend?.length) audit.suggestions.push('wireLegend is not drawn by ml-block; label the wires directly.');

  if (spec.plot?.kind === 'timeline' || spec.plot?.kind === 'heatmap') {
    audit.suggestions.push(`Plot kind "${spec.plot.kind}" gets a minimal Seaborn rendering in ml-block; annotations, baselines, insets and hatching are not drawn.`);
  }

  const nodeIds = new Set<string>();
  for (const n of spec.nodes) {
    if (nodeIds.has(n.id)) audit.violations.push(`Duplicate node id "${n.id}".`);
    nodeIds.add(n.id);
    normalizeNode(n, note);
  }

  const groupIds = new Set(spec.groups.map((g) => g.id));
  for (const g of spec.groups) {
    if (g.badge) {
      if (!g.repeat) {
        g.repeat = g.badge;
        note(`Group "${g.id}": badge "${g.badge}" moved to the external left-margin multiplier.`);
      } else note(`Group "${g.id}": removed badge "${g.badge}" (repeat already set).`);
      delete g.badge;
    }
    if (g.parent && !groupIds.has(g.parent)) {
      audit.violations.push(`Group "${g.id}" references unknown parent "${g.parent}".`);
      delete g.parent;
    }
  }
  // Break parent cycles so layout can always walk to a root.
  for (const g of spec.groups) {
    const seen = new Set([g.id]);
    let curr = g;
    while (curr.parent) {
      if (seen.has(curr.parent)) {
        audit.violations.push(`Group parent cycle at "${curr.id}".`);
        delete curr.parent;
        break;
      }
      seen.add(curr.parent);
      curr = spec.groups.find((x) => x.id === curr.parent)!;
    }
  }
  for (const n of spec.nodes) {
    if (n.group && !groupIds.has(n.group)) {
      audit.violations.push(`Node "${n.id}" references unknown group "${n.group}".`);
      delete n.group;
    }
  }
  normalizeSpans(spec, audit);
  normalizeZooms(spec, audit);
  spec.edges = spec.edges.filter((e) => {
    const ok = [e.from, e.to].every((id) => nodeIds.has(id) || groupIds.has(id));
    if (!ok) audit.violations.push(`Edge ${e.from} -> ${e.to} references an unknown id and was dropped.`);
    return ok;
  });
  return { spec, audit };
}

/** spanGroups must name 2+ populated sibling columns; the spanning node itself lives beside them, not inside one. */
function normalizeSpans(spec: DiagramSpec, audit: StyleAuditReport) {
  const groups = new Map(spec.groups.map((g) => [g.id, g]));
  const populated = new Set<string>();
  for (const n of spec.nodes) {
    if (n.spanGroups) continue;
    for (let g = n.group ? groups.get(n.group) : undefined; g; g = g.parent ? groups.get(g.parent) : undefined) populated.add(g.id);
  }
  for (const n of spec.nodes) {
    if (!n.spanGroups) continue;
    const ids = [...new Set(n.spanGroups)];
    for (const id of ids) if (!groups.has(id)) audit.violations.push(`Node "${n.id}" spans unknown group "${id}".`);
    const valid = ids.filter((id) => populated.has(id));
    const parents = new Set(valid.map((id) => groups.get(id)!.parent));
    if (valid.length >= 2 && parents.size > 1) audit.violations.push(`Node "${n.id}": spanGroups must be sibling columns with the same parent.`);
    if (valid.length < 2 || parents.size > 1 || n.kind === 'op') {
      audit.normalizations.push(`Node "${n.id}": spanGroups ignored (a block must span 2+ populated sibling columns).`);
      delete n.spanGroups;
      continue;
    }
    n.spanGroups = valid;
    const [parent] = parents;
    if (n.group !== parent) {
      audit.normalizations.push(`Node "${n.id}": moved to ${parent ? `group "${parent}"` : 'the top level'}, beside the columns it spans.`);
      if (parent) n.group = parent;
      else delete n.group;
    }
  }
}

/** zoomFrom must name a node outside the zoomed group; zoomed groups are always free-standing callouts. */
function normalizeZooms(spec: DiagramSpec, audit: StyleAuditReport) {
  const groups = new Map(spec.groups.map((g) => [g.id, g]));
  const nodes = new Map(spec.nodes.map((n) => [n.id, n]));
  const spanned = new Set(spec.nodes.flatMap((n) => n.spanGroups ?? []));
  const chain = (id?: string): string[] => {
    const out: string[] = [];
    for (let g = id ? groups.get(id) : undefined; g; g = g.parent ? groups.get(g.parent) : undefined) out.push(g.id);
    return out;
  };
  const zoomRoot = (nodeId: string) => chain(nodes.get(nodeId)?.group).find((id) => groups.get(id)!.zoomFrom);
  for (const g of spec.groups) {
    if (!g.zoomFrom) continue;
    const source = nodes.get(g.zoomFrom);
    let problem = '';
    if (!source) problem = `references unknown node "${g.zoomFrom}"`;
    else if (chain(source.group).includes(g.id)) problem = `source "${g.zoomFrom}" is inside the zoomed group`;
    else if (spanned.has(g.id)) problem = 'cannot be combined with a column referenced by spanGroups';
    if (problem) {
      audit.violations.push(`Group "${g.id}": zoomFrom ${problem}.`);
      delete g.zoomFrom;
      continue;
    }
    if (g.parent) {
      audit.normalizations.push(`Group "${g.id}": detached from parent "${g.parent}" (zoom callouts are free-standing).`);
      delete g.parent;
    }
  }
  // Break zoom cycles (A zooms from inside B while B zooms from inside A).
  for (const g of spec.groups) {
    const seen = new Set([g.id]);
    for (let next = g.zoomFrom && zoomRoot(g.zoomFrom); next; next = zoomRoot(groups.get(next)!.zoomFrom!)) {
      if (next === g.id) {
        audit.violations.push(`Group "${g.id}": zoomFrom forms a cycle.`);
        delete g.zoomFrom;
      }
      if (seen.has(next)) break;
      seen.add(next);
    }
  }
}

function normalizeNode(n: NodeSpec, note: (m: string) => void) {
  const tag = `Node "${n.id}"`;
  if (n.icon) {
    note(`${tag}: removed icon.`);
    delete n.icon;
  }
  if (n.tags?.length) note(`${tag}: removed tags.`);
  delete n.tags;
  if (n.badge) {
    if (!n.sublabel && n.badge.length <= 18) {
      n.sublabel = n.badge;
      note(`${tag}: overlapping badge converted to sublabel.`);
    } else note(`${tag}: removed overlapping badge.`);
    delete n.badge;
  }
  if (n.details && n.details.length > 2) {
    note(`${tag}: stripped ${n.details.length - 2} detail line(s) beyond the 2-line cap.`);
    n.details = n.details.slice(0, 2);
  }
  if (n.pos || n.width || n.height) {
    note(`${tag}: manual position/size ignored (column width lock).`);
    delete n.pos;
    delete n.width;
    delete n.height;
  }
  if (n.kind === 'vector-strip') n.kind = 'token-grid';
  if (n.kind === 'strata' || n.kind === 'table' || n.kind === 'matrix-patch' || n.kind === 'drum') {
    note(`${tag}: primitive "${n.kind}" is not part of ml-block; drawn as a pill.`);
    n.kind = 'default';
  }
  const isOp = n.kind === 'op' || (n.shape === 'circle' && (n.label.trim().length <= 3 || OP_LABEL.test(n.label.trim())));
  if (isOp) {
    n.kind = 'op';
    n.shape = 'circle'; // the collision auditor anchors circles by shape
    delete n.sublabel;
    delete n.details;
  } else if (n.shape !== 'rounded') {
    note(`${tag}: shape "${n.shape}" normalized to a flat rounded pill.`);
    n.shape = 'rounded';
  }
}
