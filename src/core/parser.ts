import { hasKnownIcon } from './content';
import { parseDocument, isMap, isSeq, YAMLMap, YAMLSeq, Scalar } from 'yaml';
import {
  DiagramSpec,
  DiagramSpecSchema,
  EdgeSpec,
  GroupSpec,
  NodeSpec,
} from './schema';

export interface ParseResult {
  ok: true;
  spec: DiagramSpec;
  warnings: string[];
}

export interface ParseError {
  ok: false;
  error: string;
  line?: number;
}

export type DiagramParseOutcome = ParseResult | ParseError;

export function parseDiagramYaml(yamlText: string): DiagramParseOutcome {
  try {
    const doc = parseDocument(yamlText, { prettyErrors: true });
    if (doc.errors.length > 0) {
      const first = doc.errors[0];
      return {
        ok: false,
        error: first.message,
        line: first.linePos?.[0]?.line,
      };
    }

    const raw = doc.toJS();
    if (!raw || typeof raw !== 'object') {
      return { ok: false, error: 'YAML document must be a mapping object.' };
    }

    const parsed = DiagramSpecSchema.safeParse(raw);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      const pathStr = issue.path.length > 0 ? `${issue.path.join('.')}: ` : '';
      return {
        ok: false,
        error: `${pathStr}${issue.message}`,
      };
    }

    const spec = parsed.data;
    const warnings: string[] = [];

    const validateGraph = (
      nodes: NodeSpec[],
      groups: GroupSpec[],
      edges: EdgeSpec[],
      prefix = ''
    ) => {
      const nodeIds = new Set<string>();
      for (const node of nodes) {
        if (nodeIds.has(node.id)) {
          warnings.push(`${prefix}Duplicate node id "${node.id}".`);
        }
        nodeIds.add(node.id);
      }

      const groupIds = new Set<string>();
      for (const group of groups) {
        if (groupIds.has(group.id)) {
          warnings.push(`${prefix}Duplicate group id "${group.id}".`);
        }
        groupIds.add(group.id);
      }

      for (const node of nodes) {
        if (node.icon && !hasKnownIcon(node.icon)) {
          warnings.push(`${prefix}Node "${node.id}" uses unknown icon "${node.icon}".`);
        }
        if (node.group && !groupIds.has(node.group)) {
          warnings.push(`${prefix}Node "${node.id}" references unknown group "${node.group}".`);
        }
      }

      const parentOf = new Map(groups.map((g) => [g.id, g.parent]));
      for (const group of groups) {
        if (nodeIds.has(group.id)) {
          warnings.push(`${prefix}Id "${group.id}" is used by both a node and a group.`);
        }
        if (!group.parent) continue;
        if (!groupIds.has(group.parent)) {
          warnings.push(`${prefix}Group "${group.id}" references unknown parent "${group.parent}".`);
          continue;
        }
        const seen = new Set<string>();
        let curr: string | undefined = group.parent;
        while (curr && curr !== group.id && !seen.has(curr)) {
          seen.add(curr);
          curr = parentOf.get(curr);
        }
        if (curr === group.id) {
          warnings.push(
            `${prefix}Group "${group.id}" is part of a parent cycle; the cycle is broken automatically.`
          );
        }
      }

      for (const edge of edges) {
        if (!nodeIds.has(edge.from) && !groupIds.has(edge.from)) {
          warnings.push(`${prefix}Edge references unknown source "${edge.from}".`);
        }
        if (!nodeIds.has(edge.to) && !groupIds.has(edge.to)) {
          warnings.push(`${prefix}Edge references unknown target "${edge.to}".`);
        }
      }
    };

    if (spec.panels?.length) {
      const panelIds = new Set<string>();
      spec.panels.forEach((panel, idx) => {
        const tag = panel.id ?? String.fromCharCode(97 + (idx % 26));
        if (panel.id) {
          if (panelIds.has(panel.id)) {
            warnings.push(`Duplicate panel id "${panel.id}".`);
          }
          panelIds.add(panel.id);
        }
        validateGraph(panel.nodes, panel.groups, panel.edges, `[panel ${tag}] `);
      });
    } else {
      validateGraph(spec.nodes, spec.groups, spec.edges);
    }

    return { ok: true, spec, warnings };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

function findItemMapById(seq: unknown, id: string): YAMLMap | null {
  if (!isSeq(seq)) return null;
  for (const item of seq.items) {
    if (isMap(item) && item.get('id') === id) {
      return item;
    }
  }
  return null;
}

function makeFlowPairSeq(doc: ReturnType<typeof parseDocument>, x: number, y: number): YAMLSeq {
  const seq = doc.createNode([Math.round(x), Math.round(y)]) as YAMLSeq;
  seq.flow = true;
  return seq;
}

const YAML_OUT_OPTS = { lineWidth: 120, flowCollectionPadding: false } as const;

export function updateNodePositionInYaml(
  yamlText: string,
  nodeId: string,
  pos: [number, number]
): string {
  const doc = parseDocument(yamlText);
  if (doc.errors.length > 0) return yamlText;
  const nodes = doc.get('nodes', true);
  const target = findItemMapById(nodes, nodeId);
  if (!target) return yamlText;
  target.set('pos', makeFlowPairSeq(doc, pos[0], pos[1]));
  return doc.toString(YAML_OUT_OPTS);
}

export function clearAllManualPositionsInYaml(yamlText: string): string {
  const doc = parseDocument(yamlText);
  if (doc.errors.length > 0) return yamlText;
  const nodes = doc.get('nodes', true);
  if (isSeq(nodes)) {
    for (const item of nodes.items) {
      if (isMap(item)) {
        item.delete('pos');
      }
    }
  }
  return doc.toString(YAML_OUT_OPTS);
}

export function updateNodePropsInYaml(
  yamlText: string,
  nodeId: string,
  patch: Partial<NodeSpec>
): string {
  const doc = parseDocument(yamlText);
  if (doc.errors.length > 0) return yamlText;
  const nodes = doc.get('nodes', true);
  const target = findItemMapById(nodes, nodeId);
  if (!target) return yamlText;

  for (const [key, value] of Object.entries(patch)) {
    if (key === 'id') continue;
    if (value === undefined || value === '') {
      target.delete(key);
    } else if (key === 'pos' && Array.isArray(value)) {
      target.set('pos', makeFlowPairSeq(doc, Number(value[0]), Number(value[1])));
    } else {
      target.set(key, value);
    }
  }

  return doc.toString(YAML_OUT_OPTS);
}

export function updateGroupPropsInYaml(
  yamlText: string,
  groupId: string,
  patch: Partial<GroupSpec>
): string {
  const doc = parseDocument(yamlText);
  if (doc.errors.length > 0) return yamlText;
  const groups = doc.get('groups', true);
  const target = findItemMapById(groups, groupId);
  if (!target) return yamlText;

  for (const [key, value] of Object.entries(patch)) {
    if (key === 'id') continue;
    if (value === undefined || value === '') {
      target.delete(key);
    } else {
      target.set(key, value);
    }
  }

  return doc.toString(YAML_OUT_OPTS);
}

export function updateEdgePropsInYaml(
  yamlText: string,
  edgeIndex: number,
  patch: Partial<EdgeSpec>
): string {
  const doc = parseDocument(yamlText);
  if (doc.errors.length > 0) return yamlText;
  const edges = doc.get('edges', true);
  if (!isSeq(edges) || edgeIndex < 0 || edgeIndex >= edges.items.length) {
    return yamlText;
  }
  const target = edges.items[edgeIndex];
  if (!isMap(target)) return yamlText;

  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined || value === '') {
      target.delete(key);
    } else {
      target.set(key, value);
    }
  }

  return doc.toString(YAML_OUT_OPTS);
}

export function updateDiagramMetaInYaml(
  yamlText: string,
  patch: Partial<
    Pick<DiagramSpec, 'title' | 'subtitle' | 'caption' | 'theme' | 'cardStyle' | 'direction' | 'widthMode'>
  >
): string {
  const doc = parseDocument(yamlText);
  if (doc.errors.length > 0) return yamlText;
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined || value === '') {
      doc.delete(key);
    } else {
      doc.set(key, value);
    }
  }
  return doc.toString(YAML_OUT_OPTS);
}

export function addNodeToYaml(
  yamlText: string,
  node: Pick<NodeSpec, 'id' | 'label' | 'role' | 'shape' | 'sublabel' | 'pos'>
): string {
  const doc = parseDocument(yamlText);
  if (doc.errors.length > 0) return yamlText;
  let nodes = doc.get('nodes', true);
  if (!isSeq(nodes)) {
    nodes = doc.createNode([]);
    doc.set('nodes', nodes);
  }
  const obj: Record<string, unknown> = {
    id: node.id,
    label: node.label,
    role: node.role ?? 'neutral',
    shape: node.shape ?? 'rounded',
  };
  if (node.sublabel) obj.sublabel = node.sublabel;
  const mapNode = doc.createNode(obj) as YAMLMap;
  if (node.pos) {
    mapNode.set('pos', makeFlowPairSeq(doc, node.pos[0], node.pos[1]));
  }
  (nodes as YAMLSeq).add(mapNode);
  return doc.toString(YAML_OUT_OPTS);
}

export function deleteNodeFromYaml(yamlText: string, nodeId: string): string {
  const doc = parseDocument(yamlText);
  if (doc.errors.length > 0) return yamlText;
  const nodes = doc.get('nodes', true);
  if (isSeq(nodes)) {
    nodes.items = nodes.items.filter((item) => !(isMap(item) && item.get('id') === nodeId));
  }
  const edges = doc.get('edges', true);
  if (isSeq(edges)) {
    edges.items = edges.items.filter((item) => {
      if (!isMap(item)) return true;
      const from = item.get('from');
      const to = item.get('to');
      return from !== nodeId && to !== nodeId;
    });
  }
  return doc.toString(YAML_OUT_OPTS);
}

export function addEdgeToYaml(
  yamlText: string,
  edge: Pick<EdgeSpec, 'from' | 'to'> & Partial<Pick<EdgeSpec, 'label' | 'style' | 'curve'>>
): string {
  const doc = parseDocument(yamlText);
  if (doc.errors.length > 0) return yamlText;
  let edges = doc.get('edges', true);
  if (!isSeq(edges)) {
    edges = doc.createNode([]);
    doc.set('edges', edges);
  }
  const obj: Record<string, unknown> = { from: edge.from, to: edge.to };
  if (edge.label) obj.label = edge.label;
  if (edge.style && edge.style !== 'solid') obj.style = edge.style;
  if (edge.curve && edge.curve !== 'orthogonal') obj.curve = edge.curve;
  const mapEdge = doc.createNode(obj) as YAMLMap;
  if (mapEdge.items.length <= 3) {
    mapEdge.flow = true;
  }
  (edges as YAMLSeq).add(mapEdge);
  return doc.toString(YAML_OUT_OPTS);
}

export function deleteEdgeFromYaml(yamlText: string, edgeIndex: number): string {
  const doc = parseDocument(yamlText);
  if (doc.errors.length > 0) return yamlText;
  const edges = doc.get('edges', true);
  if (isSeq(edges) && edgeIndex >= 0 && edgeIndex < edges.items.length) {
    edges.items.splice(edgeIndex, 1);
  }
  return doc.toString(YAML_OUT_OPTS);
}

export function ensureUniqueId(existing: Iterable<string>, base: string): string {
  const set = new Set(existing);
  if (!set.has(base)) return base;
  let i = 2;
  while (set.has(`${base}_${i}`)) i++;
  return `${base}_${i}`;
}

export function formatYamlScalar(value: string): string {
  const s = new Scalar(value);
  return String(s.value);
}
