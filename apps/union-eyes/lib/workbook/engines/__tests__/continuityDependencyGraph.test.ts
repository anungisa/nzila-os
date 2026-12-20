import { describe, expect, it } from 'vitest';
import { buildDependencyGraph, type DependencyGraphInput, type DependencyEdge } from '../continuityDependencyGraph';

const nodes: DependencyGraphInput['nodes'] = ['a', 'b', 'c', 'd'].map(id => ({ id, kind: 'process', label: id }));
const edge = (fromId: string, toId: string, weight: DependencyEdge['weight'] = 3): DependencyEdge => ({ fromId, toId, weight });
describe('C01.1 — load-bearing articulation metric', () => {
  it('detects internal bridge nodes in a chain but not an isolated component', () => {
    expect(buildDependencyGraph({ nodes, edges: [edge('a','b'), edge('b','c')] }).metrics.criticalArticulationCount).toBe(1);
  });
  it('does not count a node when a load-bearing alternative remains', () => {
    expect(buildDependencyGraph({ nodes, edges: [edge('a','b'), edge('b','c'), edge('c','a')] }).metrics.criticalArticulationCount).toBe(0);
  });
  it('does not equate an informational edge with a load-bearing alternative', () => {
    expect(buildDependencyGraph({ nodes, edges: [edge('a','b'), edge('b','c'), edge('c','a',1)] }).metrics.criticalArticulationCount).toBe(1);
  });
  it('refuses dangling edges, self loops, duplicate nodes and reverse duplicate edges', () => {
    for (const input of [
      { nodes, edges: [edge('a','missing')] },
      { nodes, edges: [edge('a','a')] },
      { nodes: [...nodes, nodes[0]!], edges: [] },
      { nodes, edges: [edge('a','b'), edge('b','a')] },
    ]) expect(() => buildDependencyGraph(input)).toThrow();
  });
  it('detaches the returned graph from caller mutation', () => {
    const input = { nodes: structuredClone(nodes), edges: [edge('a','b')] };
    const result = buildDependencyGraph(input);
    input.edges[0] = edge('b','c');
    expect(result.edges[0]).toEqual(edge('a','b'));
    expect(Object.isFrozen(result.edges)).toBe(true);
    expect(Object.isFrozen(result.edges[0])).toBe(true);
  });
});
