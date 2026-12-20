/**
 * ARTIFACT TYPE: Engine Helper
 * MODULE: Continuity Landscape
 * DOCTRINE_VERSION: 2.0.0
 *
 * Continuity Dependency Graph — produces an undirected adjacency view of
 * how named institutional dependencies relate (carriers ↔ processes ↔
 * governance bodies). Anti-surveillance: this graph is structural only.
 * No carrier names, no notes, no PII flow through this module.
 *
 * Pure, deterministic.
 */

export type DependencyNodeKind = 'carrier' | 'process' | 'governance_body';

export interface DependencyNode {
  readonly id: string;
  readonly kind: DependencyNodeKind;
  /** Optional non-PII label like "Carrier #3" or "Process A". Callers must avoid PII. */
  readonly label: string;
}

export interface DependencyEdge {
  readonly fromId: string;
  readonly toId: string;
  /** 1 = informational; 2 = procedural; 3 = load-bearing; 4 = institution-critical. */
  readonly weight: 1 | 2 | 3 | 4;
}

export interface DependencyGraphInput {
  readonly nodes: readonly DependencyNode[];
  readonly edges: readonly DependencyEdge[];
}

export interface DependencyGraphResult {
  readonly nodes: readonly DependencyNode[];
  readonly edges: readonly DependencyEdge[];
  readonly metrics: {
    readonly nodeCount: number;
    readonly edgeCount: number;
    readonly maxDegree: number;
    readonly meanDegree: number;
    /** Nodes whose removal increases components in the load-bearing subgraph. */
    readonly criticalArticulationCount: number;
  };
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

export function buildDependencyGraph(
  input: DependencyGraphInput,
): DependencyGraphResult {
  const nodeIds = new Set(input.nodes.map((n) => n.id));
  if (input.nodes.length > 500 || nodeIds.size !== input.nodes.length ||
      input.nodes.some(n => typeof n.id !== 'string' || !n.id || !['carrier', 'process', 'governance_body'].includes(n.kind))) {
    throw new Error('OCI_INVALID_DEPENDENCY_NODES');
  }
  const seenEdges = new Set<string>();
  for (const edge of input.edges) {
    const key = JSON.stringify([edge.fromId, edge.toId].sort());
    if (!nodeIds.has(edge.fromId) || !nodeIds.has(edge.toId) || edge.fromId === edge.toId ||
        ![1, 2, 3, 4].includes(edge.weight) || seenEdges.has(key)) {
      throw new Error('OCI_INVALID_DEPENDENCY_EDGE');
    }
    seenEdges.add(key);
  }
  const nodes = Object.freeze(input.nodes.map(n => Object.freeze({ id: n.id, kind: n.kind, label: n.label })));
  const edges = Object.freeze(input.edges.map(e => Object.freeze({ fromId: e.fromId, toId: e.toId, weight: e.weight })));

  const degree = new Map<string, number>();
  for (const n of input.nodes) degree.set(n.id, 0);
  for (const e of edges) {
    degree.set(e.fromId, (degree.get(e.fromId) ?? 0) + 1);
    degree.set(e.toId, (degree.get(e.toId) ?? 0) + 1);
  }

  const degrees = Array.from(degree.values());
  const maxDegree = degrees.reduce((a, b) => (b > a ? b : a), 0);
  const meanDegree =
    degrees.length === 0 ? 0 : degrees.reduce((a, b) => a + b, 0) / degrees.length;

  const criticalArticulationCount = countCriticalArticulations(input.nodes, edges);

  return {
    nodes,
    edges,
    metrics: {
      nodeCount: input.nodes.length,
      edgeCount: edges.length,
      maxDegree,
      meanDegree: round2(meanDegree),
      criticalArticulationCount,
    },
  };
}

/**
 * Counts articulations in the undirected load-bearing subgraph. Low-weight
 * information links cannot establish a load-bearing alternative. This is
 * structural connectivity, not a prediction of actual service failure.
 */
function countCriticalArticulations(
  nodes: readonly DependencyNode[],
  edges: readonly DependencyEdge[],
): number {
  const adjacency = new Map(nodes.map(n => [n.id, new Set<string>()]));
  for (const e of edges) {
    if (e.weight < 3) continue;
    adjacency.get(e.fromId)!.add(e.toId);
    adjacency.get(e.toId)!.add(e.fromId);
  }
  let count = 0;
  for (const [candidate, neighbors] of adjacency) {
    if (neighbors.size < 2) continue;
    const first = neighbors.values().next().value!;
    const visited = new Set<string>([candidate, first]);
    const queue = [first];
    for (let i = 0; i < queue.length; i++) {
      for (const next of adjacency.get(queue[i]!)!) {
        if (visited.has(next)) continue;
        visited.add(next);
        queue.push(next);
      }
    }
    if ([...neighbors].some(n => !visited.has(n))) count++;
  }
  return count;
}
