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
  spec.edges = spec.edges.filter((e) => {
    const ok = [e.from, e.to].every((id) => nodeIds.has(id) || groupIds.has(id));
    if (!ok) audit.violations.push(`Edge ${e.from} -> ${e.to} references an unknown id and was dropped.`);
    return ok;
  });
  return { spec, audit };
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
